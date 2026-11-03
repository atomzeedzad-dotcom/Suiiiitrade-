# Existing Graphify queries

Use this reference for a focused query against an existing `graphify-out/graph.json`. Do not rebuild the graph to answer a question.

## Query

Run one concise query using code identifiers and terms likely to appear in node labels:

```bash
graphify query "<focused question or identifiers>" --budget 600 --dfs
```

Use `--dfs` for a specific trace; omit it for a small concept neighborhood. Keep the CLI output internal and use only relevant nodes and source locations. Do not print query-expansion steps, read the entire graph, or save routine Q&A back into the graph. A saved answer becomes more corpus content and is rarely useful for a one-off coding task.

If results are empty or broad, retry once with narrower terms or an exact identifier. Use `--dfs` to follow a specific chain. The budget is approximate and may not shrink a small complete result, so narrowing is usually better than increasing it. If the graph still does not answer the question, use narrowly scoped `rg` or inspect the named source file.

## Relationship and concept lookups

Use these only when the task needs them:

```bash
graphify path "<NODE_A>" "<NODE_B>"
graphify explain "<NODE>"
```

Keep the result scoped to the requested path or concept. Do not follow every neighbor when one source file or relationship answers the question.

## Missing graph or CLI

If `graphify-out/graph.json` is missing, say the graph is unavailable and ask whether to build it; do not start a full extraction as a side effect of an ordinary code task. If the CLI is unavailable, inspect the target files directly instead of loading the graph and building a custom traversal.

## Work memory

Do not run `graphify reflect`, read `LESSONS.md`, or call `save-result` for routine repository questions. Use those only when the user explicitly asks to maintain Graphify's saved query memory or run a full Graphify workflow.


