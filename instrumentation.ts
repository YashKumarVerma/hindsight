export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return
  const { startBackground } = await import("./lib/background")
  await startBackground()
  console.log(`Hindsight: times shown in ${process.env.TZ}`)
}
