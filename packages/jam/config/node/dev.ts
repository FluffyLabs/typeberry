export const workspacePathFix =
  typeof process !== "undefined" && process.env.NODE_ENV === "development"
    ? (workspacePath: string) => (p: string) => {
        if (p.startsWith("/")) {
          return p;
        }
        return `${workspacePath}/${p}`;
      }
    : () => (p: string) => p;
