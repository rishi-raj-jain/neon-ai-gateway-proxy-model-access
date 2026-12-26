# Control which models each key can use on Neon AI Gateway

![](https://neon.com/api/og?title=Q29udHJvbCB3aGljaCBtb2RlbHMgZWFjaCBrZXkgY2FuIHVzZSBvbiBOZW9uIEFJIEdhdGV3YXk=)

<p>
  An API-compatible proxy for Neon AI Gateway on Neon Functions, with a model access module that reads allow rules, deny rules, and aliases from Neon Postgres. It checks each request before forwarding it, and it filters the model lists that SDKs and coding agents read.
</p>

Guide &rarr; https://neon.com/guides/ai-gateway-proxy-model-access

## Get started

You need Node.js 24 or later, a Neon account with [AI Gateway prepaid credits](https://neon.com/docs/ai-gateway/prepaid-credits), and the Neon CLI (`npm i -g neon@latest`).

```bash
git clone https://github.com/rishi-raj-jain/neon-ai-gateway-proxy-model-access
cd neon-ai-gateway-proxy-model-access
npm install
cp .env.example .env.local
neon link
neon psql -- -f schema.sql
neon psql -- -f model-access.sql
neon deploy
```

`neon link` asks for a project. Choose or create one in a [region that supports AI Gateway](https://neon.com/docs/ai-gateway/overview). `neon deploy` prints the proxy's function URL. Create a proxy key for a caller, which the script prints once:

```bash
node --env-file=.env.local scripts/keys.ts create --name support-bot --team support
```

Then add rules and aliases with `neon psql`, as the [guide](https://neon.com/guides/ai-gateway-proxy-model-access) shows.

## What's in the repository

- `src/policies/model-access.ts` is the model access module: alias resolution, the rule check, and the model list filter.
- `src/policies.ts` registers it after the request log.
- `model-access.sql` creates the `model_rules` and `model_aliases` tables.
- `src/` also holds the base proxy, and `schema.sql` creates its `proxy_keys` and `model_prices` tables. [Run an API-compatible proxy for Neon AI Gateway on Neon Functions](https://neon.com/guides/ai-gateway-proxy-neon-functions) explains how it works.
- `scripts/keys.ts` creates, lists, and revokes proxy keys.
- `examples/` has the client scripts from the guide, for the OpenAI, Anthropic, Google Gen AI, and AI SDKs. Set `PROXY_URL` and `PROXY_KEY`, then run one with `node examples/team-openai.ts`.

## License

MIT
