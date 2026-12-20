run_plugins_aurohub_scenario() {
  if [ "${AUROTRONE_PLUGINS_E2E_AUROHUB:-1}" = "0" ]; then
    echo "Skipping AuroHub plugin install and uninstall (AUROTRONE_PLUGINS_E2E_AUROHUB=0)."
  else
    echo "Testing AuroHub plugin install and uninstall..."

    start_aurohub_fixture_server() {
      local fixture_dir="$1"
      local server_log="$fixture_dir/aurohub-fixture.log"
      local server_port_file="$fixture_dir/aurohub-fixture-port"
      local server_pid_file="$fixture_dir/aurohub-fixture-pid"

      aurotrone_plugins_validate_fixture_log_print_bytes || return $?

      node scripts/e2e/lib/aurohub-fixture-server.cjs plugins "$server_port_file" >"$server_log" 2>&1 &
      local server_pid="$!"
      echo "$server_pid" >"$server_pid_file"
      aurotrone_plugins_register_fixture_pid_file "$server_pid_file"

      aurotrone_plugins_wait_fixture_port "$server_pid" "$server_port_file" "$server_log" "AuroHub fixture server"
      local readiness_status=$?
      [ "$readiness_status" -eq 0 ] || return "$readiness_status"
      export AUROTRONE_AUROHUB_URL="http://127.0.0.1:$(cat "$server_port_file")"
      return 0
    }

    local aurohub_default_plugin_spec="aurohub:@aurotrone/plugin-e2e-fixture"
    if [[ "${AUROTRONE_PLUGINS_E2E_LIVE_AUROHUB:-0}" = "1" ]]; then
      if [[ -z "${AUROTRONE_PLUGINS_E2E_AUROHUB_SPEC:-}" || -z "${AUROTRONE_PLUGINS_E2E_AUROHUB_ID:-}" ]]; then
        echo "Live AuroHub E2E requires AUROTRONE_PLUGINS_E2E_AUROHUB_SPEC and AUROTRONE_PLUGINS_E2E_AUROHUB_ID; the Kitchen Sink listing has been retired." >&2
        return 2
      fi
      export AUROTRONE_AUROHUB_URL="${AUROTRONE_AUROHUB_URL:-${AUROHUB_URL:-https://aurohub.ai}}"
      export NPM_CONFIG_REGISTRY="${AUROTRONE_PLUGINS_E2E_LIVE_NPM_REGISTRY:-https://registry.npmjs.org/}"
    else

      if [[ -n "${AUROTRONE_AUROHUB_URL:-}" || -n "${AUROHUB_URL:-}" ]]; then
        echo "Ignoring ambient AuroHub URL for fixture-mode plugin E2E."
      fi
      unset AUROTRONE_AUROHUB_URL AUROHUB_URL
      aurohub_fixture_dir="$(mktemp -d "$AUROTRONE_PLUGINS_TMP_DIR/aurotrone-aurohub-fixture.XXXXXX")"
      start_aurohub_fixture_server "$aurohub_fixture_dir" || return "$?"
    fi

    AUROHUB_PLUGIN_SPEC="${AUROTRONE_PLUGINS_E2E_AUROHUB_SPEC:-$aurohub_default_plugin_spec}"
    AUROHUB_PLUGIN_ID="${AUROTRONE_PLUGINS_E2E_AUROHUB_ID:-aurotrone-kitchen-sink-fixture}"
    export AUROHUB_PLUGIN_SPEC AUROHUB_PLUGIN_ID

    node scripts/e2e/lib/plugins/assertions.mjs aurohub-preflight

    run_plugins_fixture_logged install-aurohub plugins install "$AUROHUB_PLUGIN_SPEC"
    run_plugins_aurotrone_capture "$AUROTRONE_PLUGINS_TMP_DIR/plugins-aurohub-installed.json" plugins list --json
    run_plugins_aurotrone_capture "$AUROTRONE_PLUGINS_TMP_DIR/plugins-aurohub-inspect.json" plugins inspect "$AUROHUB_PLUGIN_ID" --json

    node scripts/e2e/lib/plugins/assertions.mjs aurohub-installed

    aurotrone_e2e_maybe_timeout "$AUROTRONE_PLUGINS_CLI_TIMEOUT" node "$AUROTRONE_ENTRY" plugins update "$AUROHUB_PLUGIN_ID" >"$AUROTRONE_PLUGINS_TMP_DIR/plugins-aurohub-update.log" 2>&1
    run_plugins_aurotrone_capture "$AUROTRONE_PLUGINS_TMP_DIR/plugins-aurohub-updated.json" plugins list --json
    run_plugins_aurotrone_capture "$AUROTRONE_PLUGINS_TMP_DIR/plugins-aurohub-updated-inspect.json" plugins inspect "$AUROHUB_PLUGIN_ID" --json

    node scripts/e2e/lib/plugins/assertions.mjs aurohub-updated

    run_plugins_aurotrone_logged uninstall-aurohub plugins uninstall "$AUROHUB_PLUGIN_SPEC" --force
    run_plugins_aurotrone_capture "$AUROTRONE_PLUGINS_TMP_DIR/plugins-aurohub-uninstalled.json" plugins list --json

    node scripts/e2e/lib/plugins/assertions.mjs aurohub-removed
  fi
}
