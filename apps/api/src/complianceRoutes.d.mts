export function registerComplianceRoutes(args: {
  app: any;
  auth: any;
  allow: any;
  query: (sql: string, params?: any[]) => Promise<any>;
  withTransaction: any;
}): void;
