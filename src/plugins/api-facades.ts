import { bindPluginCliProgram } from "./cli-callback-binding.js";
import { pluginInstanceState, type PluginInstanceHandle } from "./plugin-instance-scope.js";
import type { AurotronePluginCliRegistrar } from "./plugin-registration.types.js";
import type { AurotronePluginApi } from "./types.js";

type PluginApiFacadeFields = Pick<
  AurotronePluginApi,
  "agent" | "lifecycle" | "runContext" | "session"
>;
type PluginApiFacadeSource = AurotronePluginApi["session"]["state"] &
  AurotronePluginApi["session"]["workflow"] &
  AurotronePluginApi["session"]["controls"] &
  AurotronePluginApi["agent"]["events"] &
  Pick<AurotronePluginApi["agent"], "registerSubagentProfile"> &
  AurotronePluginApi["runContext"] &
  Pick<AurotronePluginApi["lifecycle"], "registerRuntimeLifecycle">;

export type AurotronePluginApiWithoutFacades = Omit<AurotronePluginApi, keyof PluginApiFacadeFields> &
  PluginApiFacadeSource;

const identitySensitiveRegistrations = new Set([
  "registerDecisionProvider",
  "registerGatewayAccessPolicy",
  "registerRepositoryIntegration",
  "registerHttpRoute",
  "registerImageGenerationProvider",
  "registerMediaUnderstandingProvider",
  "registerMigrationProvider",
  "registerMusicGenerationProvider",
  "registerRealtimeTranscriptionProvider",
  "registerRealtimeVoiceProvider",
  "registerSpeechProvider",
  "registerTranscriptSourceProvider",
  "registerVideoGenerationProvider",
  "registerWebFetchProvider",
  "registerWebSearchProvider",
]);

export function attachPluginApiFacades(api: AurotronePluginApiWithoutFacades): AurotronePluginApi {
  const {
    emitAgentEvent,
    registerSubagentProfile,
    setRunContext,
    getRunContext,
    clearRunContext,
    registerSessionAction,
    sendSessionAttachment,
    scheduleSessionTurn,
    unscheduleSessionTurnsByTag,
    steerActiveRun,
    ...retained
  } = api;
  return {
    ...retained,
    session: {
      state: { registerSessionExtension: api.registerSessionExtension },
      workflow: {
        enqueueNextTurnInjection: api.enqueueNextTurnInjection,
        steerActiveRun,
        registerSessionSchedulerJob: api.registerSessionSchedulerJob,
        sendSessionAttachment,
        scheduleSessionTurn,
        unscheduleSessionTurnsByTag,
      },
      controls: {
        registerSessionAction,
        registerControlUiDescriptor: api.registerControlUiDescriptor,
      },
    },
    agent: {
      ...(registerSubagentProfile ? { registerSubagentProfile } : {}),
      events: {
        registerAgentEventSubscription: api.registerAgentEventSubscription,
        emitAgentEvent,
      },
    },
    runContext: { setRunContext, getRunContext, clearRunContext },
    lifecycle: { registerRuntimeLifecycle: api.registerRuntimeLifecycle },
  };
}

export function proxyPluginApiMethods(
  api: AurotronePluginApi,
  handler: Pick<ProxyHandler<object>, "get">,
): AurotronePluginApi {
  const proxy = <T extends object>(target: T): T => new Proxy<T>(target, handler);
  return proxy({
    ...api,
    session: {
      state: proxy(api.session.state),
      workflow: proxy(api.session.workflow),
      controls: proxy(api.session.controls),
    },
    agent: proxy({ ...api.agent, events: proxy(api.agent.events) }),
    runContext: proxy(api.runContext),
    lifecycle: {
      ...api.lifecycle,
      registerRuntimeLifecycle: proxy(api.lifecycle).registerRuntimeLifecycle,
    },
  });
}

export function instrumentPluginInstanceApi(
  api: AurotronePluginApi,
  instance?: PluginInstanceHandle,
): AurotronePluginApi {
  if (!instance) {
    return api;
  }
  api.lifecycle = { ...api.lifecycle, ...instance.lifecycle };
  const instrumented = proxyPluginApiMethods(api, {
    get: (target, key, receiver) => {
      const value = Reflect.get(target, key, receiver);
      if (
        typeof value !== "function" ||
        typeof key !== "string" ||
        (!key.startsWith("register") && key !== "on" && key !== "onConversationBindingResolved")
      ) {
        return value;
      }
      if (key === "registerCli" || key === "registerNodeCliFeature") {
        return (registrar: AurotronePluginCliRegistrar, ...options: unknown[]) =>
          instance.run(() =>
            Reflect.apply(value, target, [
              instance.wrap(async (context: Parameters<AurotronePluginCliRegistrar>[0]) => {
                const [{ withPluginCliServiceScheduler }, { toPluginCommandFailure }] =
                  await Promise.all([
                    import("./cli-service-scheduler.js"),
                    import("../cli/failure-output.js"),
                  ]);
                return withPluginCliServiceScheduler(instance, () => {
                  bindPluginCliProgram(context.program, toPluginCommandFailure);
                  return registrar(context);
                });
              }),
              ...options.map((option) => instance.wrap(option)),
            ]),
          );
      }
      return (...args: unknown[]) =>
        instance.run(() =>
          Reflect.apply(
            value,
            target,
            key === "registerTool"
              ? args
              : args.map((arg) =>
                  identitySensitiveRegistrations.has(key)
                    ? instance.adopt(arg)
                    : instance.wrap(arg),
                ),
          ),
        );
    },
  });
  pluginInstanceState.values.setHost(instrumented, instance);
  return instrumented;
}
