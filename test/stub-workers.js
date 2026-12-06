// Stands in for 'cloudflare:workers' so src/watch.js loads in a browser test.
export class DurableObject {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }
}
