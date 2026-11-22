/** Every key the app keeps in the browser's storage, in one place, so none is reused by mistake. */
export const STORAGE_KEYS = {
  token: "agx.token", // sessionStorage: the API token, for this tab (api/auth)
  jobs: "agx.jobs", // sessionStorage: the jobs to resume after a reload (session/jobs)
  playground: "agx.playground", // sessionStorage: the Playground's setup (session/playgroundStore)
  evaluate: "agx.evaluate", // sessionStorage: Evaluate's pipeline choice and label (session/evaluateStore)
  goneJobs: "agx.goneJobs", // sessionStorage: jobs the server no longer has (session/playgroundStore)
  resultJob: "agx.resultJob", // sessionStorage: the job the Playground last put in the URL (session/playgroundStore)
  sidebar: "agx.sidebar", // localStorage: whether the sidebar is open (App)
  dataset: "agx.dataset", // localStorage: the dataset Evaluate last ran on (views/evaluate/useDataset)
} as const;
