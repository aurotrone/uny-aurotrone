

def test_parse_ddg_results_and_search_action():
    from uny.web import parse_ddg_results
    html = '''<div class="result">
      <a class="result__a" href="https://example.com/news">Top News Today</a>
      <a class="result__snippet" href="#">Big story details here</a>
    </div>
    <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Freal.example%2Fa&amp;rut=x">Other</a>'''
    res = parse_ddg_results(html, count=5)
    assert res[0]["title"] == "Top News Today"
    assert res[0]["url"] == "https://example.com/news"
    assert "Big story" in res[0]["snippet"]


def test_parse_action_includes_search():
    from uny.runner import parse_action
    kind, arg = parse_action("UNY_SEARCH: today top news india")
    assert kind == "UNY_SEARCH" and arg == "today top news india"
