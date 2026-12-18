export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startNodeRuntime } = await import("@/server/bootstrap/runtime");
    await startNodeRuntime();
  }
}
