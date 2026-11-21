/** Every key the app keeps in the browser's storage, in one place, so none is reused by mistake. */
export const STORAGE_KEYS = {
  token: "agx.token", // sessionStorage: the API token, for this tab (api/auth)
  jobs: "agx.jobs", // sessionStorage: the jobs to resume after a reload (session/jobs)
  playground: "agx.playground", // sessionStorage: the Playground's setup (session/playgroundStore)
  resultUrl: "agx.resultUrl", // sessionStorage: which job the Playground's URL means (session/playgroundStore)
  sidebar: "agx.sidebar", // localStorage: whether the sidebar is open (App)
  dataset: "agx.dataset", // localStorage: the dataset Evaluate last ran on (views/evaluate/useDataset)
} as const;
