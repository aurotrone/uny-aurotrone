# UNY Plugin SDK

Naya tool add karna ho to runner ka code chhedna zaroori nahi: plugins folder
me ek Python file daalo, bot restart ke bina naya action live ho jata hai
(handler har start pe fresh load karta hai; restart hi kafi hai).

## Contract

`~/.uny/plugins/` (ya `UNY_PLUGINS` env) me koi bhi `*.py` file jisme:

```python
from uny.sdk import SDK_VERSION

def register(ctx):
    def weather(arg, chat_id):
        page = ctx.fetch(f"https://wttr.in/{arg}?format=j1")
        return f"{arg}: {page['text'][:200]}"

    return {
        "name": "weather",           # optional
        "version": SDK_VERSION,      # optional
        "actions": {"UNY_WEATHER": weather},
        "help": {"UNY_WEATHER": "city ka mausam"},
    }
```

Rules:
- Action name `UNY_` se start hona chahiye (badon me), warna skip.
- Har action `(arg: str, chat_id: int) -> str` leta hai aur string wapas deta hai.
- Sab plugin actions owner-only hain (UNY_OWNERS allowlist ke bahar blocked).
- Ek kharab plugin poora runner nahi girata: wo skip ho jata hai.
- Purana style `register()` (bina ctx) bhi chalta hai.

## SDK: `ctx` pe kya milta hai

| call | kaam |
|---|---|
| `ctx.run(cmd, timeout=60)` | shell command, output text |
| `ctx.fetch(url)` | web page: `{"title", "text", ...}` (WebToolError khud pakdo) |
| `ctx.read(path, limit=4000)` | file padho |
| `ctx.write(path, content)` | file likho |
| `ctx.remember(text, category)` | agent ki permanent memory me daalo |
| `ctx.audit(event, detail)` | audit log me entry |
| `ctx.chat(prompt, max_tokens=400)` | ek-shot LLM sawal |
| `ctx.plugin_name`, `ctx.sdk_version` | meta |

`UNY_PLUGINS` command se loaded plugins ki list dekh sakte ho.
