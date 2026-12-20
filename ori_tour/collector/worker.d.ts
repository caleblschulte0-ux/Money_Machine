// Types for the plain-JS Worker, so the tests can call it.
export function handle(request: Request, env: unknown, now?: Date): Promise<Response>;
declare const worker: { fetch(request: Request, env: unknown): Promise<Response> };
export default worker;
