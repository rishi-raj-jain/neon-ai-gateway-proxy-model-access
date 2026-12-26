import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic({
  baseURL: `${process.env.PROXY_URL}/anthropic`,
  apiKey: process.env.PROXY_KEY,
});

for (const model of ['claude-haiku-5-5', 'claude-sonnet-5-5']) {
  try {
    await client.messages
      .stream({ model, max_tokens: 50, messages: [{ role: 'user', content: 'Say hi' }] })
      .finalMessage();
    console.log(`${model}: ok`);
  } catch (err) {
    if (!(err instanceof Anthropic.APIError)) throw err;
    console.log(`${model}: ${err.status} ${(err.error as any)?.error?.message}`);
  }
}
