export interface SyncTaskPlan {
  taskName: "NoahMemoryBridgeSync";
  execute: string;
  argument: string;
  trigger: "AtLogOn";
  runLevel: "Limited";
  restartCount: 3;
  multipleInstances: "IgnoreNew";
  rollback: "remove";
  requiresApproval: true;
}

export function quoteTaskText(value: string): string {
  return `"${value.replaceAll("\"", "\"\"")}"`;
}

export function planSyncAutostart(input: { executable: string; cliPath: string; store: string }): SyncTaskPlan {
  return {
    taskName: "NoahMemoryBridgeSync",
    execute: input.executable,
    argument: `${quoteTaskText(input.cliPath)} sync watch --store ${quoteTaskText(input.store)}`,
    trigger: "AtLogOn",
    runLevel: "Limited",
    restartCount: 3,
    multipleInstances: "IgnoreNew",
    rollback: "remove",
    requiresApproval: true,
  };
}
