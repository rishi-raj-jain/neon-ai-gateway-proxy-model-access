import OpenAI from 'openai';

const client = new OpenAI({
  baseURL: `${process.env.PROXY_URL}/v1`,
  apiKey: process.env.PROXY_KEY,
});

for (const model of ['qwen3-embedding-0-6b', 'bge-large-en']) {
  try {
    const res = await client.embeddings.create({ model, input: 'Branching for Postgres' });
    console.log(`${model}: ${res.data[0].embedding.length} dimensions`);
  } catch (err) {
    if (!(err instanceof OpenAI.APIError)) throw err;
    console.log(`${model}: ${err.status} ${err.error?.message}`);
  }
}
