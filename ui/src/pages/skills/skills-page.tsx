import type { SkillsSearchParams } from "@aurotrone/gateway-protocol";
import {
  createDeferred,
  createEffect,
  createMemo,
  createSignal,
  createStore,
  onSettled,
  refresh,
  Show,
} from "solid-js";
import type { GatewayBrowserClient } from "../../api/gateway.ts";
import type { SolidRouteProps } from "../../app-route-types.tsx";
import {
  hasOperatorAdminAccess,
  hasOperatorReadAccess,
  hasOperatorWriteAccess,
} from "../../app/operator-access.ts";
import { FloatingHeaderActions } from "../../components/solid/floating-header-actions.tsx";
import { SettingsWorkspace } from "../../components/solid/settings-workspace.tsx";
import { canCallGatewayMethod } from "../../lib/gateway-methods.ts";
import { projectApplicationConfig } from "../../lib/reactive/application.ts";
import { useApplication } from "../../lib/reactive/context.ts";
import { projectAgents } from "../../lib/reactive/domain-capabilities.ts";
import { useGatewayPage } from "../../lib/reactive/gateway-page.ts";
import { listen } from "../../lib/reactive/listener.ts";
import { observeState } from "../../lib/reactive/observe-state.ts";
import { projectOwner } from "../../lib/reactive/projection.ts";
import {
  loadSkillCategories,
  type SkillCategoryDirectory,
} from "../../lib/skills/aurohub-search.ts";
import {
  closeAuroHubDetail,
  createSkillsChangeReloader,
  installFromAuroHub,
  installSkill,
  loadAuroHubDetail,
  loadSkillCard,
  loadSkills,
  refreshSkills,
  retireSkillsReads,
  reconcileSkillsAgentId,
  saveSkillApiKey,
  setSkillsAgentId,
  updateSkillEdit,
  updateSkillEnabled,
  type SkillsState,
} from "../../lib/skills/index.ts";
import { PluginIconOwner, pluginIconFetchContext } from "../plugins/plugin-icon-owner.ts";
import { pluginsHubPanel } from "../plugins/plugins-hub.ts";
import { createSkillLibrary } from "./library-state.ts";
import { SkillLibraryNavigation, SkillLibraryPageMenu } from "./library-toolbar.tsx";
import { SkillLibrary, SkillLibraryDialogs, SkillLibraryFeedback } from "./library-view.tsx";
import { createSkillsMutationPresentation } from "./mutation-presentation.ts";
import { createSkillPages } from "./skill-page-route.ts";
import { createSkillsDiscoveryRequest } from "./skills-discovery-request.ts";
import { SkillsHeader } from "./skills-header.tsx";
import { createSkillsData } from "./skills-page-state.ts";
import type {
  AuroHubDetailReceipt,
  SkillsPageProps,
  SkillsPresentation,
  SkillsRouteData,
} from "./view-types.ts";
import { Skills } from "./view.tsx";

export function createSkillsRenderer(surface: "discovery" | "settings") {
  return (props: SolidRouteProps<SkillsRouteData>) => (
    <Show when={Boolean(props.data)}>
      <SkillsPage routeData={props.data} surface={surface} />
    </Show>
  );
}

export function SkillsPage(props: SkillsPageProps) {
  const context = useApplication();
  const surface = () => props.surface ?? "settings";
  let admittedSurface: ReturnType<typeof surface> | undefined;
  let lastSearchScope:
    | readonly [GatewayBrowserClient | null, boolean, number, ReturnType<typeof surface>]
    | undefined;
  const [local, setLocal] = createStore<SkillsPresentation>({
    skillsFilter: "",
    skillsStatusFilter: "all",
    skillsDetailKey: null,
    aurohubSearchQuery: "",
    aurohubCategory: null,
  });
  let active = true;
  let routeDataInitialized = false;
  let pendingAgentRoute: SkillsRouteData | undefined;
  let accessSignature = "";
  const skills = observeState<SkillsState>({
    ...createSkillsData(),
    get client() {
      return context.gateway.snapshot.client;
    },
    get connected() {
      return context.gateway.snapshot.phase === "connected";
    },
    get runtimeConfig() {
      return context.runtimeConfig;
    },
  });
  const data = skills.state;
  const runtimeConfig = projectOwner(context.runtimeConfig, (owner) => owner.state);
  const verdictCompletion = createMemo(() => skills.read().aurohubVerdictsRead);
  const acceptedVerdicts = createMemo(() => skills.read().aurohubVerdicts);
  const readAuroHubVerdicts = createDeferred(() => {
    const receipt = verdictCompletion();
    const value = acceptedVerdicts();
    return (receipt?.completion ?? Promise.resolve({ value, error: null })).then((outcome) => {
      if (outcome.error) {
        throw new Error(outcome.error);
      }
      return outcome.value;
    });
  });
  const [detailReceipt, setDetailReceipt] = createSignal<AuroHubDetailReceipt | null>(null);
  const search = createSkillsDiscoveryRequest(data);
  const gateway = useGatewayPage({
    getGateway: () => context.gateway,
    onIdentityChange: resetLoadedSkillState,
    onSnapshot: ({ snapshot }) => {
      if (snapshot.phase !== "connected" || !snapshot.hello) {
        return;
      }
      const auth = snapshot.hello.auth ?? null;
      const nextAccess = [
        hasOperatorReadAccess(auth),
        hasOperatorWriteAccess(auth),
        hasOperatorAdminAccess(auth),
      ];
      const nextSignature = nextAccess.join(":");
      if (accessSignature === nextSignature) {
        return;
      }
      accessSignature = nextSignature;
      gateway.invalidate();
      invalidateSkillRequests();
      if (!nextAccess[0]) {
        resetLoadedSkillState();
      } else {
        if (!nextAccess[1]) {
          library.reset();
        }
        if (!nextAccess[2]) {
          data.skillEdits = {};
        }
      }
    },
    invalidateRequests: invalidateSkillRequests,
    ensureInitialData: (change) => {
      const reconnect = change.becameConnected && !change.initial;
      if (reconnect) {
        void library.load(change.snapshot);
      }
      ensureInitialData();
      if (reconnect && routeDataInitialized && !pendingAgentRoute) {
        void loadSkills(data);
      }
    },
  });
  const detailClient = createMemo(() => gateway.client);
  const detailEpoch = createMemo(() => gateway.epoch);
  const categoryClient = createMemo(() =>
    surface() === "discovery" &&
    canCallGatewayMethod(gateway.snapshot, "skills.categories", "operator.read")
      ? gateway.client
      : null,
  );
  const categoryDirectory = createMemo(() => {
    detailEpoch();
    const client = categoryClient();
    return createDeferred<SkillCategoryDirectory | null>(
      () => (client ? loadSkillCategories(client) : { categories: [] }),
      { loadingValue: null },
    );
  });
  const detailRef = createMemo(() => skills.read().aurohubDetailRef);
  const detailSnapshot = createMemo(() => skills.read().aurohubDetail);
  const detailError = createMemo(() => skills.read().aurohubDetailError);
  const detailAgent = createMemo(() => skills.read().skillsAgentId);
  const detailAgentRevision = createMemo(() => skills.read().skillsAgentRevision);
  const detailScope = () => ({
    client: detailClient(),
    epoch: detailEpoch(),
    agentId: detailAgent(),
    agentRevision: detailAgentRevision(),
  });
  const mutations = createSkillsMutationPresentation({
    state: data,
    readSkills: () => skills.read().skillsReport,
    scope: detailScope,
    readEpoch: () => gateway.readEpoch(),
    active: () => active,
  });
  const readAuroHubDetail = createMemo(() => {
    const client = detailClient();
    const epoch = detailEpoch();
    const agentId = detailAgent();
    const agentRevision = detailAgentRevision();
    const ref = detailRef();
    detailSnapshot();
    detailError();
    const receipt = detailReceipt();
    if (!ref) {
      return Promise.resolve(null);
    }
    const completion =
      receipt?.client === client &&
      receipt.epoch === epoch &&
      receipt.agentId === agentId &&
      receipt.agentRevision === agentRevision &&
      receipt.ref === ref
        ? receipt.completion
        : Promise.resolve();
    return completion.then(() => {
      if (data.aurohubDetailError) {
        throw new Error(data.aurohubDetailError);
      }
      return data.aurohubDetail;
    });
  });
  const viewState = createMemo(() => ({ ...skills.read(), ...local }));
  const config = context.config ? projectApplicationConfig(context.config) : undefined;
  const library = createSkillLibrary(gateway, () => {
    config?.revision();
    return context.config;
  });
  function retirePresentation() {
    library.retire();
    mutations.retire();
  }
  const aurohubIcons = new PluginIconOwner({
    kind: "catalog",
    getFetchContext: () => pluginIconFetchContext(context),
    isConnected: () => context.gateway.snapshot.phase === "connected",
    onUrlsChange: (urls) => {
      data.aurohubIconUrls = urls;
    },
  });
  const agents = projectAgents(context.agents);
  const syncSelection = () => {
    if (!admittedSurface) {
      return;
    }
    const previous = data.skillsAgentId;
    reconcileAgentState();
    if (routeDataInitialized && previous !== data.skillsAgentId) {
      ensureInitialData();
    }
  };
  const pageRoute = createSkillPages({
    context,
    surface,
    scope: detailScope,
    report: () => skills.read().skillsReport,
    openedKey: () => local.skillsDetailKey,
    setOpenedKey: (skillKey) => setLocal((state) => void (state.skillsDetailKey = skillKey)),
    loadCard: (skillKey) => void loadSkillCard(data, skillKey),
    aurohubRef: () => data.aurohubDetailRef,
    openAuroHub: openAuroHubDetail,
    closeAuroHub: closeDetail,
  });
  createEffect(
    () => ({
      route: props.routeData,
      surface: surface(),
      client: gateway.client,
      connected: gateway.connected,
      epoch: gateway.epoch,
      query: local.aurohubSearchQuery,
      skillPage: pageRoute.readSnapshot(),
    }),
    (current, previous) => {
      if (!previous || current.route !== previous.route || current.surface !== previous.surface) {
        if (previous && current.surface !== previous.surface) {
          retirePresentation();
        }
        admittedSurface = current.surface;
        if (!previous || current.route !== previous.route) {
          applyRouteData(current.route);
        }
        syncSelection();
        ensureInitialData();
      }
      pageRoute.synchronizeReads(current.skillPage, previous?.skillPage);
      syncSearch(
        [current.client, current.connected, current.epoch, current.surface],
        current.query,
      );
    },
  );
  onSettled(() => {
    const stopLifecycle = context.lifecycleAbortSignal
      ? listen(context.lifecycleAbortSignal, "abort", retirePresentation, { once: true })
      : () => undefined;
    let location = context.router.getState().location;
    const stopNavigation = context.router.subscribe((state) => {
      if (state.location !== location) {
        if (state.location.pathname !== location.pathname) {
          retirePresentation();
        }
        location = state.location;
        pageRoute.setLocation(location);
      }
    });
    const stopAgents = agents.subscribe(() => {
      reconcileAgentState();
      ensureInitialData();
    });
    const selections = new Set([context.settingsAgentSelection, context.agentSelection]);
    const stopSelections = Array.from(selections, (selection) =>
      selection.subscribe(() => {
        if (selection === agentSelection()) {
          syncSelection();
        }
      }),
    );
    let previousResults: SkillsState["aurohubSearchResults"] | undefined;
    let previousDetail: SkillsState["aurohubDetail"] | undefined;
    const syncIcons = () => {
      if (!active) {
        return;
      }
      const results = data.aurohubSearchResults;
      const detail = data.aurohubDetail;
      if (results === previousResults && detail === previousDetail) {
        return;
      }
      previousResults = results;
      previousDetail = detail;
      aurohubIcons.syncCatalog(
        [],
        [
          ...(results ?? []).flatMap((result) => (result.icon ? [result.icon] : [])),
          ...(detail?.skill?.icon ? [detail.skill.icon] : []),
          ...(detail?.owner?.image ? [detail.owner.image] : []),
        ],
      );
    };
    const changes = createSkillsChangeReloader(data);
    const stopChanges = context.gateway.subscribeEvents(changes.onEvent);
    const stopState = skills.subscribe(() => {
      onSettled(syncIcons);
      changes.onStateChange();
    });
    const stopSkills = () => [stopChanges, stopState].forEach((stop) => stop());
    syncSelection();
    syncIcons();
    return () => {
      active = false;
      retirePresentation();
      retireSkillsReads(data);
      [stopLifecycle, stopNavigation, stopAgents, ...stopSelections, stopSkills].forEach((stop) =>
        stop(),
      );
      search.reset();
      skills.dispose();
      aurohubIcons.reset();
    };
  });

  function syncSearch(scope: NonNullable<typeof lastSearchScope>, query: string) {
    if (lastSearchScope?.every((value, index) => value === scope[index])) {
      return;
    }
    lastSearchScope = scope;
    setLocal((state) => void (state.aurohubCategory = null));
    if (!scope[0] || !scope[1]) {
      search.reset();
      return;
    }
    performSearch({ query });
  }

  function performSearch(params: SkillsSearchParams, debounce = false) {
    const snapshot = gateway.snapshot;
    if (
      snapshot?.phase !== "connected" ||
      !hasOperatorReadAccess(snapshot.hello?.auth ?? null) ||
      admittedSurface !== "discovery" ||
      !snapshot.client
    ) {
      search.reset();
      return;
    }
    search.run(snapshot.client, params, debounce);
  }

  function agentSelection() {
    return admittedSurface === "settings" ? context.settingsAgentSelection : context.agentSelection;
  }

  function reconcileAgentState() {
    if (pendingAgentRoute) {
      return;
    }
    const agentState = context.agents.state;
    const previousAgentId = data.skillsAgentId;
    setSkillsAgentId(data, agentSelection().state.selectedId, retirePresentation);
    if (admittedSurface === "discovery" && agentState.agentsList) {
      reconcileSkillsAgentId(data, agentState.agentsList, retirePresentation);
    }
    if (previousAgentId !== data.skillsAgentId) {
      pageRoute.reset();
      closeDetail();
    }
  }

  function invalidateSkillRequests() {
    mutations.retire();
    library.invalidateRequests();
    retireSkillsReads(data);
    setDetailReceipt(null);
    data.skillsAgentRevision++;
    data.skillsLoading = false;
    data.skillOperation = null;
    search.reset();
    aurohubIcons.reconcileKeys(new Set(Object.keys(data.aurohubIconUrls)));
  }

  function resetLoadedSkillState() {
    mutations.retire();
    retireSkillsReads(data);
    setDetailReceipt(null);
    library.reset();
    search.reset();
    pageRoute.reset();
    Object.assign(data, createSkillsData(), {
      skillsAgentRevision: data.skillsAgentRevision + 1,
    });
    aurohubIcons.reset();
  }

  function applyRouteData(route: SkillsRouteData | undefined) {
    pendingAgentRoute = undefined;
    if (!route) {
      return;
    }
    routeDataInitialized = true;
    if (route.gateway !== context.gateway || route.agents !== context.agents) {
      return;
    }
    const selection = agentSelection().state;
    if (agentSelection().intentRevision !== route.selectionIntentRevision) {
      reconcileAgentState();
      return;
    }
    if (route.gatewaySnapshot.phase !== "connected") {
      if (route.requestedAgentId) {
        pendingAgentRoute = route;
        setSkillsAgentId(data, null, retirePresentation);
      }
      return;
    }
    if (!gateway.isRouteDataCurrent(route) || !canReadSkills()) {
      return;
    }
    setSkillsAgentId(data, route.selectedAgentId, retirePresentation);
    if (route.selectedAgentId && selection.selectedId !== route.selectedAgentId) {
      agentSelection().set(route.selectedAgentId);
    }
    reconcileAgentState();
    if (data.skillsAgentId !== route.selectedAgentId) {
      return;
    }
    retireSkillsReads(data);
    data.skillsLoading = false;
    data.skillsError = route.error;
    if (!route.error) {
      void loadSkills(data, { reportRead: route.reportRead });
    }
  }

  function ensureInitialData() {
    if (!admittedSurface || !canReadSkills()) {
      return;
    }
    const snapshot = context.gateway.snapshot;
    library.ensureLoaded(snapshot);
    if (!routeDataInitialized || snapshot.phase !== "connected" || !snapshot.client) {
      return;
    }
    const agentState = context.agents.state;
    if (!agentState.agentsList) {
      if (!agentState.agentsLoading) {
        void loadAgents();
      }
      return;
    }
    const route = pendingAgentRoute;
    pendingAgentRoute = undefined;
    const selection = agentSelection();
    if (
      route?.requestedAgentId &&
      route.gateway === context.gateway &&
      route.agents === context.agents &&
      route.selectionIntentRevision === selection.intentRevision &&
      agentState.agentsList.agents.some((agent) => agent.id === route.requestedAgentId) &&
      selection.state.selectedId !== route.requestedAgentId
    ) {
      setSkillsAgentId(data, route.requestedAgentId, retirePresentation);
      selection.set(route.requestedAgentId);
    }
    reconcileAgentState();
    if (!data.skillsReport && !data.skillsLoading && !data.skillsError) {
      void loadSkills(data);
    }
  }

  function canReadSkills() {
    return hasOperatorReadAccess(context.gateway.snapshot.hello?.auth ?? null);
  }

  async function loadAgents() {
    const source = context.agents;
    await source.ensureList();
    if (context.agents === source) {
      reconcileAgentState();
    }
  }

  async function refreshPage() {
    await Promise.all([refreshSkills(data, loadAgents), library.load()]);
  }

  function changeAuroHubQuery(query: string) {
    setLocal((state) => {
      state.aurohubSearchQuery = query;
    });
    data.aurohubInstallMessage = null;
    performSearch({ query, category: local.aurohubCategory?.slug }, Boolean(query.trim()));
  }

  function selectCategory(category: SkillsPresentation["aurohubCategory"]) {
    if (local.aurohubCategory?.slug === category?.slug) {
      return;
    }
    setLocal((state) => void (state.aurohubCategory = category));
    data.aurohubInstallMessage = null;
    performSearch({ query: local.aurohubSearchQuery, category: category?.slug });
  }

  function loadNextPage() {
    const cursor = search.nextPage()?.cursor;
    if (cursor) {
      performSearch({
        query: local.aurohubSearchQuery,
        category: local.aurohubCategory?.slug,
        cursor,
      });
    }
  }

  function openAuroHubDetail(ref: string) {
    const client = data.client;
    const epoch = gateway.readEpoch();
    const agentId = data.skillsAgentId;
    const agentRevision = data.skillsAgentRevision;
    const completion = loadAuroHubDetail(data, ref);
    setDetailReceipt({ client, epoch, agentId, agentRevision, ref, completion });
  }

  function closeDetail() {
    setDetailReceipt(null);
    closeAuroHubDetail(data);
  }

  function canUpdateSkills(): boolean {
    return canCallGatewayMethod(gateway.snapshot, "skills.update", "operator.admin");
  }

  function canInstallSkills(): boolean {
    return canCallGatewayMethod(gateway.snapshot, "skills.install", "operator.admin");
  }

  function canInstallFromAuroHub(): boolean {
    const current = library.state;
    return (
      current.list !== null &&
      !current.loading &&
      (library.showWorkspace()
        ? canInstallSkills()
        : library.canWrite() && Boolean(current.list.profileId))
    );
  }

  const libraryNavigation = {
    onSearch: () => pageRoute.navigateList("skills"),
    onWorkshop: () => context.navigate("skill-workshop"),
  };
  const libraryPageMenu = () => {
    const menu = () => <SkillLibraryPageMenu library={library} {...libraryNavigation} />;
    return <FloatingHeaderActions fallback={menu()}>{menu()}</FloatingHeaderActions>;
  };
  return (
    <aurotrone-skills-page>
      <Show when={!pageRoute.page()}>
        <SkillsHeader
          surface={surface()}
          onNavigate={(tab) => context.navigate(tab)}
          onSettings={() => pageRoute.navigateList("skill-settings")}
        />
      </Show>
      <SettingsWorkspace>
        <div
          style={{ contain: surface() === "settings" ? "layout" : undefined }}
          {...(surface() === "discovery" ? pluginsHubPanel("skills") : {})}
        >
          <Skills
            state={viewState()}
            mutationSkills={mutations.rows()}
            saving={mutations.saving()}
            toggleSavingSkillKey={mutations.toggle()?.skillKey}
            toggleDisabled={
              agents.read().agentsLoading ||
              library.state.busy ||
              ((skills.read().skillsLoading || skills.read().skillOperation !== null) &&
                skills.read().skillOperation !== mutations.toggle()?.operation)
            }
            readAuroHubDetail={readAuroHubDetail}
            readAuroHubVerdicts={readAuroHubVerdicts}
            readAuroHubSearch={search.read}
            readCategories={() => categoryDirectory()()}
            onRetryCategories={() => void refresh(categoryDirectory())}
            onCategoryChange={selectCategory}
            nextPage={search.nextPage()}
            onLoadMore={loadNextPage}
            aurohubSearchEpoch={gateway.epoch}
            surface={surface()}
            libraryEntries={library.state.list ? library.entries() : undefined}
            onLibraryOpen={(skillId) => void library.open(skillId)}
            library={
              surface() === "discovery" ? (
                <>
                  <SkillLibraryFeedback library={library} />
                  <SkillLibraryDialogs library={library} />
                </>
              ) : (
                <SkillLibrary
                  library={library}
                  pageMenu={libraryPageMenu}
                  navigationActions={<SkillLibraryNavigation {...libraryNavigation} />}
                />
              )
            }
            pageMenu={surface() === "discovery" ? undefined : libraryPageMenu}
            showInventory={library.showWorkspace()}
            workspaceInventoryVisible={library.state.list?.canManageWorkspace === true}
            workspaceInventoryVisibilityPending={
              library.state.list === null && library.state.loading
            }
            canUpdate={canUpdateSkills()}
            canInstall={canInstallFromAuroHub()}
            loading={
              skills.read().skillsLoading || agents.read().agentsLoading || library.state.busy
            }
            error={skills.read().skillsError ?? agents.read().agentsError}
            onFilterChange={(next) =>
              setLocal((state) => {
                state.skillsFilter = next;
              })
            }
            onStatusFilterChange={(next) =>
              setLocal((state) => {
                state.skillsStatusFilter = next;
              })
            }
            onRefresh={() => void refreshPage()}
            onToggle={(key, enabled) => {
              if (canUpdateSkills()) {
                void mutations.run(() => updateSkillEnabled(data, key, enabled, canUpdateSkills), {
                  skillKey: key,
                  enabled,
                });
              }
            }}
            onEdit={(key, value) => {
              if (canUpdateSkills()) {
                updateSkillEdit(data, key, value);
              }
            }}
            apiKeyConfig={{
              snapshot: () => runtimeConfig.read().configSnapshot,
              error: () => runtimeConfig.read().lastError,
              retry: () => void context.runtimeConfig.refreshDisplay(),
            }}
            onSaveKey={(key, replaceable) => {
              if (canUpdateSkills()) {
                const current = () => replaceable(context.runtimeConfig.state.configSnapshot, key);
                void mutations.run(() => saveSkillApiKey(data, key, current, canUpdateSkills));
              }
            }}
            onInstall={(skillKey, name, installId) => {
              if (canInstallSkills()) {
                void mutations.run(() => installSkill(data, skillKey, name, installId));
              }
            }}
            listHref={pageRoute.listHref()}
            installedHref={pageRoute.installedHref}
            auroHubHref={pageRoute.auroHubHref}
            onDetailOpen={pageRoute.openInstalled}
            onDetailClose={pageRoute.close}
            onSkillCardRetry={(skillKey) => void loadSkillCard(data, skillKey)}
            onAuroHubQueryChange={changeAuroHubQuery}
            onAuroHubQuerySubmit={search.submit}
            onAuroHubDetailOpen={pageRoute.openAuroHub}
            onAuroHubInstall={(ref, version) => {
              if (!canInstallFromAuroHub()) {
                return;
              }
              if (!library.showWorkspace()) {
                library.edit((state) => {
                  state.importSource = { slug: ref, version };
                  state.importSlug = "";
                });
                library.setImportOpen(true);
              } else {
                void mutations.run(() => installFromAuroHub(data, ref, version));
              }
            }}
          />
        </div>
      </SettingsWorkspace>
    </aurotrone-skills-page>
  );
}
declare module "@solidjs/web" {
  namespace JSX {
    interface IntrinsicElements {
      "aurotrone-skills-page": HTMLAttributes<HTMLElement>;
    }
  }
}
