import OpenAI from 'openai';

const client = new OpenAI({
  baseURL: `${process.env.PROXY_URL}/v1`,
  apiKey: process.env.PROXY_KEY,
});

for (const model of ['claude-haiku-5-5', 'claude-sonnet-5-5']) {
  try {
    await client.chat.completions.create({
      model,
      max_tokens: 50,
      messages: [{ role: 'user', content: 'Say hi' }],
    });
    console.log(`${model}: ok`);
  } catch (err) {
    if (!(err instanceof OpenAI.APIError)) throw err;
    console.log(`${model}: ${err.status} ${err.error?.message}`);
  }
}
