import snapshot from '../data/snapshot.json';
import { handle } from './app.js';

export default {
  fetch(request: Request, env: Record<string, unknown>): Promise<Response> {
    return handle(request, env, snapshot);
  },
};
