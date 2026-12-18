/**
 * Railway public GraphQL API (`https://backboard.railway.com/graphql/v2`). Every query and
 * mutation the plugin sends lives here, so `test/queries.test.ts` can check them all against the
 * schema (`npm run check:schema` validates them against the live endpoint).
 */

export const API_URL = 'https://backboard.railway.com/graphql/v2'

const DEPLOYMENT = `id status createdAt updatedAt statusUpdatedAt url staticUrl canRedeploy canRollback deploymentStopped meta serviceId environmentId creator { name email }`

export const Q = {
  me: `query Me { me { id name email workspaces { id name } } }`,

  /** What a workspace token can read about its own workspace. */
  workspace: `query Workspace($workspaceId: String!) { workspace(workspaceId: $workspaceId) { id name } }`,

  workspaceProjects: `query WorkspaceProjects($workspaceId: String!) {
  projects(workspaceId: $workspaceId, first: 200, orderBy: UPDATED_AT_DESC) {
    edges { node { id name description updatedAt workspaceId } }
  }
}`,

  /** Personal projects (no workspace) and the fallback for workspace tokens without `me`. */
  projects: `query Projects {
  projects(first: 200, orderBy: UPDATED_AT_DESC) {
    edges { node { id name description updatedAt workspaceId } }
  }
}`,

  /** Light per-project status for the overview: each service's latest deployment per environment. */
  projectStatus: `query ProjectStatus($id: String!) {
  project(id: $id) {
    id primaryEnvironmentId
    environments(first: 20) { edges { node { id name isEphemeral
      serviceInstances(first: 100) { edges { node { serviceId serviceName latestDeployment { id status createdAt } } } }
    } } }
  }
}`,

  project: `query Project($id: String!) {
  project(id: $id) {
    id name description updatedAt workspaceId primaryEnvironmentId
    services(first: 100) { edges { node { id name icon } } }
    environments(first: 20) { edges { node { id name isEphemeral
      serviceInstances(first: 100) { edges { node {
        id serviceId serviceName environmentId region numReplicas sleepApplication cronSchedule nextCronRunAt
        startCommand buildCommand rootDirectory healthcheckPath restartPolicyType builder upstreamUrl
        source { repo image }
        domains { serviceDomains { id domain targetPort } customDomains { id domain targetPort } }
        latestDeployment { ${DEPLOYMENT} }
      } } }
      volumeInstances(first: 50) { edges { node { id mountPath currentSizeMB sizeMB serviceId state volume { id name } } } }
    } } }
  }
}`,

  deployments: `query Deployments($projectId: String!, $environmentId: String!, $serviceId: String!, $first: Int!) {
  deployments(first: $first, input: { projectId: $projectId, environmentId: $environmentId, serviceId: $serviceId }) {
    edges { node { ${DEPLOYMENT} } }
  }
}`,

  deploymentLogs: `query DeploymentLogs($deploymentId: String!, $limit: Int, $startDate: DateTime, $filter: String) {
  deploymentLogs(deploymentId: $deploymentId, limit: $limit, startDate: $startDate, filter: $filter) { timestamp message severity }
}`,

  buildLogs: `query BuildLogs($deploymentId: String!, $limit: Int, $startDate: DateTime, $filter: String) {
  buildLogs(deploymentId: $deploymentId, limit: $limit, startDate: $startDate, filter: $filter) { timestamp message severity }
}`,

  httpLogs: `query HttpLogs($deploymentId: String!, $limit: Int, $afterDate: String, $filter: String) {
  httpLogs(deploymentId: $deploymentId, limit: $limit, afterDate: $afterDate, filter: $filter) {
    timestamp method path host httpStatus totalDuration srcIp requestId edgeRegion
  }
}`,

  variables: `query Variables($projectId: String!, $environmentId: String!, $serviceId: String) {
  variables(projectId: $projectId, environmentId: $environmentId, serviceId: $serviceId, unrendered: true)
}`,

  domains: `query Domains($projectId: String!, $environmentId: String!, $serviceId: String!) {
  domains(projectId: $projectId, environmentId: $environmentId, serviceId: $serviceId) {
    serviceDomains { id domain targetPort }
    customDomains { id domain targetPort status { verified certificateStatus certificateErrorMessage dnsRecords { fqdn recordType requiredValue currentValue status } } }
  }
}`,

  metrics: `query Metrics($projectId: String!, $environmentId: String!, $serviceId: String!, $startDate: DateTime!, $sampleRateSeconds: Int, $measurements: [MetricMeasurement!]!) {
  metrics(projectId: $projectId, environmentId: $environmentId, serviceId: $serviceId, startDate: $startDate, sampleRateSeconds: $sampleRateSeconds, averagingWindowSeconds: $sampleRateSeconds, measurements: $measurements) {
    measurement values { ts value }
  }
}`,
  /** Billed so far this billing period (needs billing access to the workspace). */
  billing: `query Billing($workspaceId: String!) {
  workspace(workspaceId: $workspaceId) { id customer { currentUsage billingPeriod { start end } } }
}`,

  /** Railway's end-of-period usage estimate per project (usage units, priced in model.ts). */
  estimates: `query Estimates($workspaceId: String, $measurements: [MetricMeasurement!]!) {
  estimatedUsage(workspaceId: $workspaceId, measurements: $measurements) { projectId measurement estimatedValue }
}`,

  /** Usage so far this period per project (fallback when there is no estimate). */
  usageSoFar: `query UsageSoFar($workspaceId: String, $startDate: DateTime, $measurements: [MetricMeasurement!]!) {
  usage(workspaceId: $workspaceId, startDate: $startDate, measurements: $measurements, groupBy: [PROJECT_ID]) { measurement value tags { projectId } }
}`,
} as const

export const M = {
  runCron: `mutation RunCron($input: DeploymentInstanceExecutionCreateInput!) { deploymentInstanceExecutionCreate(input: $input) }`,
  redeploy: `mutation Redeploy($id: String!) { deploymentRedeploy(id: $id) { id status } }`,
  restart: `mutation Restart($id: String!) { deploymentRestart(id: $id) }`,
  rollback: `mutation Rollback($id: String!) { deploymentRollback(id: $id) }`,
  remove: `mutation Remove($id: String!) { deploymentRemove(id: $id) }`,
  cancel: `mutation Cancel($id: String!) { deploymentCancel(id: $id) }`,
  stop: `mutation Stop($id: String!) { deploymentStop(id: $id) }`,
  deployLatest: `mutation DeployLatest($serviceId: String!, $environmentId: String!) { serviceInstanceDeployV2(serviceId: $serviceId, environmentId: $environmentId) }`,
  variableUpsert: `mutation VariableUpsert($input: VariableUpsertInput!) { variableUpsert(input: $input) }`,
  variableDelete: `mutation VariableDelete($input: VariableDeleteInput!) { variableDelete(input: $input) }`,
  serviceDomainCreate: `mutation ServiceDomainCreate($input: ServiceDomainCreateInput!) { serviceDomainCreate(input: $input) { id domain } }`,
  customDomainCreate: `mutation CustomDomainCreate($input: CustomDomainCreateInput!) { customDomainCreate(input: $input) { id domain } }`,
  serviceDomainDelete: `mutation ServiceDomainDelete($id: String!) { serviceDomainDelete(id: $id) }`,
  customDomainDelete: `mutation CustomDomainDelete($id: String!) { customDomainDelete(id: $id) }`,
} as const
