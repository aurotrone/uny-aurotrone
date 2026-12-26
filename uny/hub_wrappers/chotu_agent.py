#!/usr/bin/env python3
"""UNY hub wrapper: chotu-agent (CodeAgent) ko ek task pe headless chalata hai.

Usage: python3 chotu_agent.py "task text"
Env: CHOTU_API_BASE (default https://integrate.api.nvidia.com/v1),
     CHOTU_API_KEY (zaroori), CHOTU_MODEL (default nemotron lightning).
"""
from __future__ import annotations

import os
import sys


def main() -> int:
    task = " ".join(sys.argv[1:]).strip()
    if not task:
        print("chotu wrapper: task text chahiye (argv[1])", file=sys.stderr)
        return 2
    try:
        from chotu_agent import CodeAgent, OpenAIServerModel
    except ImportError as exc:
        print(f"chotu wrapper: chotu_agent import nahi hua ({exc}); "
              "repo clone karke 'pip install -e .' karo", file=sys.stderr)
        return 3

    api_key = os.environ.get("CHOTU_API_KEY", "")
    if not api_key:
        print("chotu wrapper: CHOTU_API_KEY env nahi hai", file=sys.stderr)
        return 4

    model = OpenAIServerModel(
        model_id=os.environ.get("CHOTU_MODEL", "nvidia/nemotron-3.5-lightning-30b-a3b"),
        api_base=os.environ.get("CHOTU_API_BASE", "https://integrate.api.nvidia.com/v1"),
        api_key=api_key,
    )
    agent = CodeAgent(tools=[], model=model, add_base_tools=True, verbosity_level=0)
    result = agent.run(task)
    print(result)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
