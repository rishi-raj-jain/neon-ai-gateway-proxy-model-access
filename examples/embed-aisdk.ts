import { createNeon } from '@neon/ai-sdk-provider';
import { embed } from 'ai';

const neon = createNeon({ baseURL: process.env.PROXY_URL, apiKey: process.env.PROXY_KEY });

for (const model of ['qwen3-embedding-0-6b', 'bge-large-en']) {
  try {
    const { embedding } = await embed({
      model: neon.embeddingModel(model),
      value: 'Branching for Postgres',
      maxRetries: 0,
    });
    console.log(`${model}: ${embedding.length} dimensions`);
  } catch (err: any) {
    console.log(`${model}: ${err.statusCode} ${err.message}`);
  }
}
