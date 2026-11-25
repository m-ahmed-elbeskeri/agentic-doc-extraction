/** The server's settings (GET and PUT /api/env). */
export interface EnvVar {
  name: string;
  group: string;
  secret: boolean;
  help: string;
  set: boolean;
  preview: string | null;
  source: "environment" | ".env" | null;
  editable: boolean; // false: only where the server starts can set it (the API token)
  // Folder and file settings only:
  kind?: "dir" | "file";
  default?: string;
  must_exist?: boolean;
  effective?: string; // the path in use, resolved against the project root
  exists?: boolean;
}

export interface EnvState {
  editable: boolean;
  dotenv: string;
  root: string;
  vars: EnvVar[];
}

/** `value` null clears; `persist` also writes the env file. */
export interface EnvEdit {
  value: string | null;
  persist: boolean;
}
