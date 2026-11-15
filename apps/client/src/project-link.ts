import { randomUUID } from "node:crypto";
import { redactRemoteUrl } from "./remote-url.js";
import { canonicalizeProjectPath, sameProjectPath } from "./canonicalize-path.js";
import { loadProjectPathMap, saveProjectPathMap, type ProjectPathEntry } from "./path-map.js";
import type { SecretStore } from "./secret-store.js";

export async function registerProject(input: {
  store: SecretStore;
  directory: string;
  projectPath: string;
  remoteUrl?: string;
}): Promise<{ ok: true; projectId: string; path: string; created: boolean } | { ok: false; reason: string }> {
  const canonical = canonicalizeProjectPath(input.projectPath);
  if (!canonical.ok) return canonical;
  const loaded = await loadProjectPathMap(input.store, input.directory);
  const entries = loaded.ok ? loaded.entries : [];
  if (!loaded.ok && loaded.reason !== "path_map_missing") return loaded;
  const existing = entries.find((entry) => sameProjectPath(entry.absolutePath, canonical.path));
  if (existing !== undefined) return { ok: true, projectId: existing.projectId, path: existing.absolutePath, created: false };
  const projectId = randomUUID();
  const remote = input.remoteUrl === undefined ? null : redactRemoteUrl(input.remoteUrl);
  entries.push({
    projectId,
    absolutePath: canonical.path,
    optedIn: true,
    remoteUrl: remote,
    currentTaskId: null,
  });
  const saved = await saveProjectPathMap(input.store, input.directory, entries);
  if (!saved.ok) return saved;
  return { ok: true, projectId, path: canonical.path, created: true };
}

export async function linkProject(input: {
  store: SecretStore;
  directory: string;
  projectId: string;
  projectPath: string;
}): Promise<{ ok: true; projectId: string; path: string } | { ok: false; reason: string }> {
  const canonical = canonicalizeProjectPath(input.projectPath);
  if (!canonical.ok) return canonical;
  const loaded = await loadProjectPathMap(input.store, input.directory);
  const entries = loaded.ok ? loaded.entries : [];
  if (!loaded.ok && loaded.reason !== "path_map_missing") return loaded;
  const pathOwner = entries.find((entry) => sameProjectPath(entry.absolutePath, canonical.path));
  if (pathOwner !== undefined && pathOwner.projectId !== input.projectId) {
    return { ok: false, reason: "path_already_linked" };
  }
  const current = entries.find((entry) => entry.projectId === input.projectId);
  if (current === undefined) {
    entries.push({
      projectId: input.projectId,
      absolutePath: canonical.path,
      optedIn: true,
      remoteUrl: null,
      currentTaskId: null,
    });
  } else {
    current.absolutePath = canonical.path;
    current.optedIn = true;
  }
  const saved = await saveProjectPathMap(input.store, input.directory, entries);
  if (!saved.ok) return saved;
  return { ok: true, projectId: input.projectId, path: canonical.path };
}

export async function selectTask(input: {
  store: SecretStore;
  directory: string;
  projectId: string;
  taskId?: string;
}): Promise<{ ok: true; taskId: string } | { ok: false; reason: string }> {
  const loaded = await loadProjectPathMap(input.store, input.directory);
  if (!loaded.ok) return loaded;
  const current = loaded.entries.find((entry) => entry.projectId === input.projectId);
  if (current === undefined) return { ok: false, reason: "project_not_registered" };
  const taskId = input.taskId ?? randomUUID();
  current.currentTaskId = taskId;
  const saved = await saveProjectPathMap(input.store, input.directory, loaded.entries);
  if (!saved.ok) return saved;
  return { ok: true, taskId };
}

export function resolveCollectionTarget(
  roots: readonly string[],
  entries: readonly ProjectPathEntry[],
): { ok: true; entry: ProjectPathEntry } | { ok: false; reason: "not_opted_in" | "ambiguous_workspace" } {
  const matched = new Map<string, ProjectPathEntry>();
  for (const root of roots) {
    const canonical = canonicalizeProjectPath(root);
    if (!canonical.ok) continue;
    for (const entry of entries) {
      if (entry.optedIn === false) continue;
      if (sameProjectPath(entry.absolutePath, canonical.path)) matched.set(entry.projectId, entry);
    }
  }
  if (matched.size === 0) return { ok: false, reason: "not_opted_in" };
  if (matched.size > 1) return { ok: false, reason: "ambiguous_workspace" };
  const entry = [...matched.values()][0];
  if (entry === undefined) return { ok: false, reason: "not_opted_in" };
  return { ok: true, entry };
}
