import { setTimeout as sleep } from 'node:timers/promises';
import { MongoNetworkError, MongoServerSelectionError } from 'mongodb';

export async function connectStartupDatabase(client, wait = sleep) {
  for (let attempt = 1; attempt <= 12; attempt += 1) {
    try {
      await client.connect();
      return;
    } catch (error) {
      const unavailable = error instanceof MongoServerSelectionError || error instanceof MongoNetworkError;
      if (!unavailable || attempt === 12) throw error;
      console.warn('MongoDB unavailable during startup (attempt %d/12), retrying in 5s', attempt);
      await wait(5000);
    }
  }
}
