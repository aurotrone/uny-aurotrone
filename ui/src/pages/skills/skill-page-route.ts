import type { RouteLocation } from "@aurotrone/uirouter";
import { createMemo, createSignal } from "solid-js";
import type { GatewayBrowserClient } from "../../api/gateway.ts";
import type { SkillStatusEntry, SkillStatusReport } from "../../api/types.ts";
import {
  pathForAuroHubSkill,
  pathForInstalledSkill,
  pathForRoute,
  type SkillPageRef,
} from "../../app-route-paths.ts";
import type { ApplicationContext } from "../../app/context.ts";
import { skillPageForLocation, skillsRouteLocation } from "./route-location.ts";

type Surface = "discovery" | "settings";

function createSkillPageRoute(options: {
  context: ApplicationContext;
  surface: () => Surface;
  scope: () => { agentId: string | null };
}) {
  const { context } = options;
  const [location, setLocation] = createSignal<RouteLocation>(context.router.getState().location);
  const page = createMemo(() => skillPageForLocation(location(), context.basePath), {
    equals: (left, right) =>
      left === right ||
      (left?.kind === "installed" &&
        right?.kind === "installed" &&
        left.skillKey === right.skillKey) ||
      (left?.kind === "aurohub" && right?.kind === "aurohub" && left.ref === right.ref),
  });
  const listRoute = (): "skills" | "skill-settings" =>
    options.surface() === "discovery" ? "skills" : "skill-settings";
  const agentSearch = (route: ReturnType<typeof listRoute>) => {
    const explicit = new URLSearchParams(skillsRouteLocation(location()).search).get("agent");
    const agentId = options.scope().agentId ?? explicit;
    const defaultId = context.agents.state.agentsList?.defaultId;
    return agentId && (explicit !== null || route !== listRoute() || agentId !== defaultId)
      ? `?agent=${encodeURIComponent(agentId)}`
      : "";
  };
  const installedPath = (skillKey: string) =>
    pathForInstalledSkill(skillKey, options.surface(), context.basePath);
  const auroHubPath = (ref: string) => pathForAuroHubSkill(ref, context.basePath);
  return {
    page,
    setLocation,
    listHref: () => `${pathForRoute(listRoute(), context.basePath)}${agentSearch(listRoute())}`,
    installedHref: (skillKey: string) => installedPath(skillKey) + agentSearch(listRoute()),
    auroHubHref: (ref: string) => auroHubPath(ref) + agentSearch("skills"),
    openInstalled(this: void, skillKey: string) {
      context.navigate(listRoute(), {
        pathname: installedPath(skillKey),
        search: agentSearch(listRoute()),
      });
    },
    openAuroHub(this: void, ref: string) {
      context.navigate("skills", {
        pathname: auroHubPath(ref),
        search: agentSearch("skills"),
      });
    },
    close(this: void) {
      context.navigate(listRoute(), { search: agentSearch(listRoute()) });
    },
    navigateList(route: "skills" | "skill-settings") {
      context.navigate(route, { search: agentSearch(route) });
    },
  };
}

function createSkillPageReads(options: {
  page: () => SkillPageRef | null;
  scope: () => {
    client: GatewayBrowserClient | null;
    epoch: number;
    agentId: string | null;
    agentRevision: number;
  };
  cardSkill: (skillKey: string) => SkillStatusEntry | undefined;
  openedKey: () => string | null;
  openInstalled: (skillKey: string | null) => void;
  loadCard: (skillKey: string) => void;
  aurohubRef: () => string | null;
  openAuroHub: (ref: string) => void;
  closeAuroHub: () => void;
}) {
  let cardScope = "";
  let aurohubScope = "";
  const readSnapshot = () => {
    const page = options.page();
    return {
      page,
      ...options.scope(),
      openedKey: options.openedKey(),
      aurohubRef: options.aurohubRef(),
      skill: page?.kind === "installed" ? options.cardSkill(page.skillKey) : undefined,
    };
  };
  const synchronizeReads = (
    current: ReturnType<typeof readSnapshot>,
    previous: ReturnType<typeof readSnapshot> | undefined,
  ) => {
    const scope = `${current.epoch}\u0000${current.agentId ?? ""}\u0000${current.agentRevision}`;
    const page = current.page;
    const skillKey = page?.kind === "installed" ? page.skillKey : null;
    if (current.openedKey !== skillKey) {
      options.openInstalled(skillKey);
    }
    const cardRequest =
      skillKey && current.skill?.skillCard?.present ? `${skillKey}\u0000${scope}` : "";
    if (
      skillKey &&
      cardRequest &&
      current.client &&
      (cardRequest !== cardScope || current.skill !== previous?.skill)
    ) {
      options.loadCard(skillKey);
    }
    cardScope = cardRequest;
    const ref = page?.kind === "aurohub" ? page.ref : null;
    if (!ref) {
      aurohubScope = "";
      if (current.aurohubRef) {
        options.closeAuroHub();
      }
      return;
    }
    const detailRequest = `${ref}\u0000${scope}`;
    if (current.client && current.agentId && detailRequest !== aurohubScope) {
      aurohubScope = detailRequest;
      options.openAuroHub(ref);
    }
  };
  return {
    readSnapshot,
    synchronizeReads,
    reset() {
      cardScope = "";
      aurohubScope = "";
    },
  };
}

export function createSkillPages(options: {
  context: ApplicationContext;
  surface: () => Surface;
  scope: () => {
    client: GatewayBrowserClient | null;
    epoch: number;
    agentId: string | null;
    agentRevision: number;
  };
  report: () => SkillStatusReport | null | undefined;
  openedKey: () => string | null;
  setOpenedKey: (skillKey: string | null) => void;
  loadCard: (skillKey: string) => void;
  aurohubRef: () => string | null;
  openAuroHub: (ref: string) => void;
  closeAuroHub: () => void;
}) {
  const route = createSkillPageRoute(options);
  const reads = createSkillPageReads({
    ...options,
    page: route.page,
    cardSkill: (skillKey) => options.report()?.skills.find((skill) => skill.skillKey === skillKey),
    openInstalled: (skillKey) => {
      options.setOpenedKey(skillKey);
      if (skillKey) {
        void options.context.runtimeConfig.ensureDisplayLoaded();
      }
    },
  });
  return { ...route, ...reads };
}
