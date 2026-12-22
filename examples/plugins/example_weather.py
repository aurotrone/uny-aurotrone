"""Example UNY plugin: city ka mausam (SDK style).

Copy this file into ~/.uny/plugins/ and restart the runner; then
"UNY_WEATHER: Mumbai" works as an owner-only action.
"""
from uny.sdk import SDK_VERSION


def register(ctx):
    def weather(arg, chat_id):
        city = (arg or "").strip() or "Delhi"
        try:
            page = ctx.fetch(f"https://wttr.in/{city}?format=j1")
            cur = (page.get("data") or {}).get("current_condition", [{}])[0]
            return (f"{city}: {cur.get('temp_C', '?')}C, "
                    f"{cur.get('weatherDesc', [{}])[0].get('value', '?')}")
        except Exception as exc:  # noqa: BLE001
            return f"mausam nahi mila: {exc}"

    def note(arg, chat_id):
        ctx.remember(f"plugin note: {arg}")
        ctx.audit("note.saved", {"chars": len(arg or "")})
        return "yaad rakh liya"

    return {
        "name": "example_weather",
        "version": SDK_VERSION,
        "actions": {"UNY_WEATHER": weather, "UNY_NOTE": note},
        "help": {"UNY_WEATHER": "city ka mausam (wttr.in)",
                 "UNY_NOTE": "plugin memory me note daalo"},
    }
