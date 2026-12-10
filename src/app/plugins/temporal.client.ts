/** Loads the Temporal polyfill in browsers without it, before any page code runs. */
export default defineNuxtPlugin({
  name: "temporal",
  enforce: "pre",
  async setup() {
    if (!("Temporal" in globalThis)) {
      await import("temporal-polyfill/global");
    }
  },
});
