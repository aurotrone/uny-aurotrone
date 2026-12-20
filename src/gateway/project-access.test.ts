import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearRuntimeConfigSnapshot,
  setRuntimeConfigSnapshot,
} from "../config/runtime-snapshot.js";
import type { AurotroneConfig } from "../config/types.aurotrone.js";
import {
  prepareUserProfileCatalog,
  readResidentUserProfileIdentity,
} from "../state/user-profile-list.js";
import { mergeProfiles, setUserProfileRole } from "../state/user-profile-writes.worker.js";
import { ensureProfileForEmail } from "../state/user-profiles.js";
import { withAurotroneTestState } from "../test-utils/aurotrone-test-state.js";
import {
  canRequesterUseRepositoryUrl,
  filterProjectsForRequester,
  projectRequesterForClient,
  projectRequesterForProfile,
  type ProjectRequester,
  resolveProjectAccess,
  resolveRunProjectRequester,
} from "./project-access.js";

const cfg = {} as AurotroneConfig;
const guest: ProjectRequester = { kind: "operator", scopes: ["operator.sessions.write"] };
const contributor: ProjectRequester = {
  kind: "operator",
  scopes: ["operator.read", "operator.sessions.write"],
};
const maintainer: ProjectRequester = { kind: "operator", scopes: ["operator.write"] };

function project(name: string) {
  return {
    id: name,
    source: "registered" as const,
    originUrl: `https://github.com/project-access-test/${name}.git`,
  };
}

function visibilityFetch(
  visibility: Record<string, string | number>,
  permissions: Record<string, string | number> = {},
  logins: Record<number, string> = {},
  owners: Record<string, number> = {},
) {
  const fetchImpl = vi.fn<typeof fetch>(async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = new URL(url).pathname.split("/");
    if (path.at(-2) === "user") {
      const id = Number(path.at(-1));
      return Response.json({ id, login: logins[id] ?? `user${id}` });
    }
    if (path.at(-1) === "permission") {
      const login = path.at(-2) ?? "";
      const permission = permissions[`${path.at(-4)}:${login}`];
      const owner = Number(/^user(\d+)$/u.exec(login)?.[1] ?? owners[login]);
      return typeof permission === "number"
        ? Response.json({ message: "error" }, { status: permission })
        : Response.json({ permission: permission ?? "none", user: { id: owner, login } });
    }
    const name = path.at(-1) ?? "";
    const answer = visibility[name];
    if (typeof answer === "number") {
      return Response.json({ message: "error" }, { status: answer });
    }
    return Response.json({ visibility: answer });
  });
  vi.stubGlobal("fetch", fetchImpl);
  return fetchImpl;
}

describe("project access", () => {
  beforeEach(() => {
    vi.stubEnv("GH_TOKEN", "");
    vi.stubEnv("GITHUB_TOKEN", "");
    setRuntimeConfigSnapshot(cfg);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    clearRuntimeConfigSnapshot();
  });

  it("limits restricted roles to public GitHub repositories and agent workspaces", async () => {
    const fetchImpl = visibilityFetch({
      site: "public",
      aurotroneorg: "private",
      handbook: "internal",
      gone: 404,
    });
    const projects = [
      project("site"),
      project("aurotroneorg"),
      project("handbook"),
      project("gone"),
      {
        id: "port",
        source: "registered" as const,
        originUrl: "https://github.com:8443/project-access-test/site.git",
      },
      {
        id: "gitlab",
        source: "registered" as const,
        originUrl: "https://gitlab.com/aurotrone/site.git",
      },
      { id: "local", source: "registered" as const },
      { id: "workspace:main", source: "workspace" as const },
    ];

    for (const requester of [guest, contributor]) {
      await expect(filterProjectsForRequester(cfg, projects, requester)).resolves.toEqual([
        project("site"),
        { id: "workspace:main", source: "workspace" },
      ]);
    }
    expect(fetchImpl).toHaveBeenCalledTimes(4);

    fetchImpl.mockClear();
    await expect(filterProjectsForRequester(cfg, projects, maintainer)).resolves.toEqual(projects);
    await expect(
      canRequesterUseRepositoryUrl(cfg, project("aurotroneorg").originUrl, { kind: "internal" }),
    ).resolves.toBe(true);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("adds role-granted projects that the person's GitHub account can read", async () => {
    vi.stubEnv("GH_TOKEN", "service-token");
    const fetchImpl = visibilityFetch(
      { site: "public", aurotroneorg: "private", handbook: 403, secret: "private" },
      { "aurotroneorg:user101": "read", "handbook:user101": "write", "secret:user101": "none" },
    );
    const projects = [project("site"), project("aurotroneorg"), project("handbook")];
    const listed: ProjectRequester = {
      ...guest,
      projects: ["aurotroneorg", "stale-id"],
      githubAccountIds: [101],
    };
    await expect(filterProjectsForRequester(cfg, projects, listed)).resolves.toEqual([
      project("site"),
      project("aurotroneorg"),
    ]);
    await expect(
      filterProjectsForRequester(cfg, projects, { ...listed, projects: "*" }),
    ).resolves.toEqual(projects);
    await expect(
      canRequesterUseRepositoryUrl(cfg, project("aurotroneorg").originUrl, listed),
    ).resolves.toBe(false);

    const access = (name: string, requester: ProjectRequester) =>
      resolveProjectAccess(cfg, project(name), requester, { fresh: true });
    await expect(access("site", listed)).resolves.toBe("public");
    await expect(access("aurotroneorg", listed)).resolves.toBe("granted");
    await expect(access("aurotroneorg", guest)).resolves.toBeUndefined();
    await expect(access("handbook", { ...listed, projects: "*" })).resolves.toBe("granted");
    await expect(access("aurotroneorg", maintainer)).resolves.toBe("full");
    await expect(
      resolveProjectAccess(cfg, { id: "workspace:main", source: "workspace" }, guest),
    ).resolves.toBe("full");
    fetchImpl.mockClear();
    await expect(filterProjectsForRequester(cfg, projects, maintainer)).resolves.toEqual(projects);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("denies a granted private repository without the person's GitHub access", async () => {
    vi.stubEnv("GH_TOKEN", "service-token");
    const fetchImpl = visibilityFetch(
      { aurotroneorg: "private" },
      { "aurotroneorg:user101": "read", "aurotroneorg:user202": "none", "aurotroneorg:user303": 403 },
    );
    const granted = (...githubAccountIds: number[]): ProjectRequester => ({
      ...guest,
      projects: "*",
      ...(githubAccountIds.length ? { githubAccountIds } : {}),
    });
    const access = (requester: ProjectRequester, target = project("aurotroneorg")) =>
      resolveProjectAccess(cfg, target, requester, { fresh: true });
    await expect(access(granted(101))).resolves.toBe("granted");
    await expect(access(granted())).resolves.toBeUndefined();
    await expect(access(granted(202))).resolves.toBeUndefined();
    await expect(access(granted(303))).resolves.toBeUndefined();
    await expect(access(granted(202, 101))).resolves.toBe("granted");
    const local = { id: "local", source: "registered" as const };
    const gitlab = {
      id: "gitlab",
      source: "registered" as const,
      originUrl: "https://gitlab.com/project-access-test/aurotroneorg.git",
    };
    await expect(resolveProjectAccess(cfg, local, granted(), { fresh: true })).resolves.toBe(
      "granted",
    );
    await expect(resolveProjectAccess(cfg, gitlab, granted(), { fresh: true })).resolves.toBe(
      "granted",
    );
    await expect(resolveProjectAccess(cfg, local, guest, { fresh: true })).resolves.toBeUndefined();
    for (const originUrl of [
      "git@github.com:project-access-test/aurotroneorg.git",
      "github.com:project-access-test/aurotroneorg.git",
      "ssh://git@github.com/project-access-test/aurotroneorg.git",
      "http://github.com/project-access-test/aurotroneorg.git",
      "https://GitHub.com./project-access-test/aurotroneorg.git",
      "https://www.github.com/project-access-test/aurotroneorg.git",
      "https://github.com:8443/project-access-test/aurotroneorg.git",
    ]) {
      await expect(
        access(granted(), { ...project("aurotroneorg"), originUrl }),
        originUrl,
      ).resolves.toBeUndefined();
    }
    expect(
      fetchImpl.mock.calls.map(([input]) =>
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
      ),
    ).toContain(
      "https://api.github.com/repos/project-access-test/aurotroneorg/collaborators/user101/permission",
    );
    await expect(
      resolveProjectAccess(
        { gateway: { github: { host: "www.ghe.example.test" } } } as AurotroneConfig,
        {
          ...project("aurotroneorg"),
          originUrl: "https://www.ghe.example.test/project-access-test/aurotroneorg.git",
        },
        granted(),
        { fresh: true },
      ),
    ).resolves.toBeUndefined();
    const enterprise = {
      gateway: {
        github: { host: "ghe.example.test", apiBaseUrl: "https://ghe.example.test/api/v3" },
      },
    } as AurotroneConfig;
    await expect(
      resolveProjectAccess(
        enterprise,
        {
          ...project("aurotroneorg"),
          originUrl: "https://ghe.example.test/project-access-test/aurotroneorg.git",
        },
        granted(101),
        { fresh: true },
      ),
    ).resolves.toBeUndefined();
    vi.stubEnv("GH_TOKEN", "");
    await expect(access(granted(101))).resolves.toBeUndefined();
  });

  it("checks the verified account, not a login someone else now holds", async () => {
    vi.stubEnv("GH_TOKEN", "service-token");
    visibilityFetch(
      { aurotroneorg: "private" },
      { "aurotroneorg:recycled": "read" },
      { 101: "recycled" },
      { recycled: 999 },
    );
    await expect(
      resolveProjectAccess(
        cfg,
        project("aurotroneorg"),
        { ...guest, projects: "*", githubAccountIds: [101] },
        { fresh: true },
      ),
    ).resolves.toBeUndefined();
  });

  it("caches GitHub access per person and repository until a fresh source handoff", async () => {
    vi.stubEnv("GH_TOKEN", "service-token");
    let now = Date.now();
    using _ = vi.spyOn(Date, "now").mockImplementation(() => now);
    const permissions: Record<string, string | number> = { "aurotroneorg:user111": "read" };
    visibilityFetch({ aurotroneorg: "private" }, permissions);
    const requester: ProjectRequester = { ...guest, projects: "*", githubAccountIds: [111] };
    const check = (fresh = false) =>
      filterProjectsForRequester(cfg, [project("aurotroneorg")], requester, { fresh });
    await expect(check()).resolves.toHaveLength(1);
    permissions["aurotroneorg:user111"] = "none";
    await expect(check()).resolves.toHaveLength(1);
    await expect(check(true)).resolves.toHaveLength(0);
    permissions["aurotroneorg:user111"] = 502;
    now += 10 * 60_000;
    await expect(check()).resolves.toHaveLength(0);
    permissions["aurotroneorg:user111"] = "read";
    await expect(check()).resolves.toHaveLength(1);
    await expect(
      filterProjectsForRequester(cfg, [project("aurotroneorg")], {
        ...requester,
        githubAccountIds: [222],
      }),
    ).resolves.toHaveLength(0);
  });

  it("does not reuse an older discovery request for a fresh source handoff", async () => {
    const started = Promise.withResolvers<void>();
    const held = Promise.withResolvers<Response>();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(() => {
        started.resolve();
        return held.promise;
      })
      .mockResolvedValue(Response.json({ visibility: "private" }));
    vi.stubGlobal("fetch", fetchImpl);
    const discovery = canRequesterUseRepositoryUrl(cfg, project("race").originUrl, guest);
    await started.promise;
    const handoff = canRequesterUseRepositoryUrl(cfg, project("race").originUrl, guest, {
      fresh: true,
    });
    held.resolve(Response.json({ visibility: "public" }));
    await expect(handoff).resolves.toBe(false);
    await expect(discovery).resolves.toBe(true);
  });

  it("binds background runs to the creator's live role", async () => {
    await withAurotroneTestState({ scenario: "minimal" }, async () => {
      const profile = ensureProfileForEmail("guest@example.test");
      const catalog = await prepareUserProfileCatalog();
      using _ = { [Symbol.dispose]: catalog.release };
      const roles = {
        default: "guest",
        definitions: {
          guest: {
            scopes: ["operator.sessions.write"],
            sessions: { others: "view" },
            agents: ["main"],
            projects: ["aurotroneorg"],
          },
        },
      };
      const roleCfg = { gateway: { roles } } as AurotroneConfig;
      expect(resolveRunProjectRequester(roleCfg, { profileId: profile.id })).toEqual({
        ...guest,
        projects: ["aurotroneorg"],
      });
      const revokedCfg = structuredClone(roleCfg);
      delete revokedCfg.gateway!.roles!.definitions.guest!.projects;
      expect(resolveRunProjectRequester(revokedCfg, { profileId: profile.id })).toEqual(guest);
      const operatorAuthority = { profileId: profile.id, scopes: ["operator.sessions.write"] };
      expect(resolveRunProjectRequester(roleCfg, { operatorAuthority })).toEqual({
        ...guest,
        projects: ["aurotroneorg"],
      });
      expect(resolveRunProjectRequester(revokedCfg, { operatorAuthority })).toEqual(guest);
      expect(
        resolveRunProjectRequester(roleCfg, {
          profileId: profile.id,
          operatorAuthority: { profileId: profile.id, scopes: [] },
        }),
      ).toEqual({ kind: "operator", scopes: [], projects: ["aurotroneorg"] });
      expect(
        resolveRunProjectRequester(roleCfg, {
          operatorAuthority: { profileId: profile.id, scopes: ["operator.write"] },
        }),
      ).toEqual(maintainer);
      expect(resolveRunProjectRequester(roleCfg, {})).toEqual({ kind: "internal" });
      expect(resolveRunProjectRequester(cfg, { profileId: profile.id })).toEqual({
        kind: "internal",
      });
    });
  });

  it("keeps live grants on the admitted profile when it is merged into another person", async () => {
    await withAurotroneTestState({ scenario: "minimal" }, async () => {
      const merged = ensureProfileForEmail("merged-guest@example.test");
      const staff = ensureProfileForEmail("staff@example.test");
      setUserProfileRole(staff.id, "staff");
      const catalog = await prepareUserProfileCatalog();
      using _ = { [Symbol.dispose]: catalog.release };
      const role = {
        scopes: ["operator.sessions.write" as const],
        sessions: { others: "view" as const },
      };
      const roleCfg = {
        gateway: {
          roles: {
            default: "guest",
            definitions: {
              guest: { ...role, agents: ["main"] },
              staff: { ...role, agents: ["main"], projects: ["staff-secret"] },
            },
          },
        },
      } as AurotroneConfig;
      const scopes = ["operator.sessions.write"];
      const staffGrant = { ...guest, projects: ["staff-secret"] };
      expect(projectRequesterForProfile(roleCfg, scopes, staff.id)).toEqual(staffGrant);
      mergeProfiles(merged.id, staff.id);
      const operatorAuthority = { profileId: merged.id, scopes };
      expect(resolveRunProjectRequester(roleCfg, { operatorAuthority })).toEqual(guest);
      expect(projectRequesterForProfile(roleCfg, scopes, merged.id)).toEqual(guest);
      expect(resolveRunProjectRequester(roleCfg, { profileId: merged.id })).toEqual(guest);
      const aliasClient = {
        connect: { scopes },
        authenticatedUserProfile: { profileId: merged.id },
        preparedSessionProfile: readResidentUserProfileIdentity(staff.id),
      } as unknown as Parameters<typeof projectRequesterForClient>[0];
      expect(projectRequesterForClient(aliasClient, roleCfg)).toEqual(staffGrant);
    });
  });

  it("caches visibility by API and repository, expires answers and retries failures", async () => {
    let now = Date.now();
    using _ = vi.spyOn(Date, "now").mockImplementation(() => now);
    const visibility: Record<string, string | number> = { cached: "public", flaky: 403 };
    const fetchImpl = visibilityFetch(visibility);
    const check = (name = "cached", fresh = false) =>
      canRequesterUseRepositoryUrl(cfg, project(name).originUrl, guest, { fresh });

    await expect(check()).resolves.toBe(true);
    visibility.cached = "private";
    await expect(check()).resolves.toBe(true);
    await expect(check("cached", true)).resolves.toBe(false);
    visibility.cached = "public";
    await expect(check()).resolves.toBe(false);
    now += 10 * 60_000;
    await expect(check()).resolves.toBe(true);
    await expect(check("flaky")).resolves.toBe(false);
    visibility.flaky = "public";
    await expect(check("flaky")).resolves.toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(5);

    const enterprise = {
      gateway: {
        github: { host: "ghe.example.test", apiBaseUrl: "https://ghe.example.test/api/v3" },
      },
    };
    const enterpriseProject = {
      source: "registered" as const,
      originUrl: "https://ghe.example.test/project-access-test/cached.git",
    };
    visibility.cached = "internal";
    await expect(
      canRequesterUseRepositoryUrl(enterprise, enterpriseProject.originUrl, guest),
    ).resolves.toBe(false);
    expect(fetchImpl.mock.lastCall?.[0]).toBe(
      "https://ghe.example.test/api/v3/repos/project-access-test/cached",
    );
    await expect(check()).resolves.toBe(true);
  });
});
