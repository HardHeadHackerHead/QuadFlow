/** Shapes of the Railway API answers the plugin reads (see queries.ts). */

export type DeploymentStatus =
  | 'BUILDING'
  | 'CRASHED'
  | 'DEPLOYING'
  | 'FAILED'
  | 'INITIALIZING'
  | 'NEEDS_APPROVAL'
  | 'QUEUED'
  | 'REMOVED'
  | 'REMOVING'
  | 'SKIPPED'
  | 'SLEEPING'
  | 'SUCCESS'
  | 'WAITING'

export interface Edges<T> {
  edges: { node: T }[]
}

export interface Workspace {
  id: string
  name: string
}

export interface Me {
  id: string
  name: string | null
  email: string
  workspaces: Workspace[]
}

export interface ProjectSummary {
  id: string
  name: string
  description: string | null
  updatedAt: string
  workspaceId: string | null
}

export interface DeploymentMeta {
  commitHash?: string
  commitMessage?: string
  commitAuthor?: string
  branch?: string
  repo?: string
  image?: string
  reason?: string
  [k: string]: unknown
}

export interface Deployment {
  id: string
  status: DeploymentStatus
  createdAt: string
  updatedAt?: string
  statusUpdatedAt?: string | null
  url?: string | null
  staticUrl?: string | null
  canRedeploy?: boolean
  canRollback?: boolean
  deploymentStopped?: boolean
  meta?: DeploymentMeta | null
  serviceId?: string | null
  environmentId?: string
  creator?: { name: string | null; email: string } | null
}

export interface ServiceDomain {
  id: string
  domain: string
  targetPort: number | null
}

export interface DnsRecord {
  fqdn: string
  recordType: string
  requiredValue: string
  currentValue: string
  status: string
}

export interface CustomDomain extends ServiceDomain {
  status?: {
    verified: boolean
    certificateStatus: string
    certificateErrorMessage: string | null
    dnsRecords: DnsRecord[]
  }
}

export interface AllDomains {
  serviceDomains: ServiceDomain[]
  customDomains: CustomDomain[]
}

export interface ServiceInstance {
  id: string
  serviceId: string
  serviceName: string
  environmentId: string
  region: string | null
  numReplicas: number | null
  sleepApplication: boolean | null
  cronSchedule: string | null
  nextCronRunAt: string | null
  startCommand: string | null
  buildCommand: string | null
  rootDirectory: string | null
  healthcheckPath: string | null
  restartPolicyType: string
  builder: string
  upstreamUrl: string | null
  source: { repo: string | null; image: string | null } | null
  domains: AllDomains
  latestDeployment: Deployment | null
}

export interface VolumeInstance {
  id: string
  mountPath: string
  currentSizeMB: number
  sizeMB: number
  serviceId: string | null
  state: string | null
  volume: { id: string; name: string }
}

export interface Environment {
  id: string
  name: string
  isEphemeral: boolean
  serviceInstances: Edges<ServiceInstance>
  volumeInstances: Edges<VolumeInstance>
}

export interface Project {
  id: string
  name: string
  description: string | null
  updatedAt: string
  workspaceId: string | null
  primaryEnvironmentId: string | null
  services: Edges<{ id: string; name: string; icon: string | null }>
  environments: Edges<Environment>
}

/** `projectStatus` query. */
export interface ProjectStatusAnswer {
  id: string
  primaryEnvironmentId: string | null
  environments: Edges<{
    id: string
    name: string
    isEphemeral: boolean
    serviceInstances: Edges<{ serviceId: string; serviceName: string; latestDeployment: { id: string; status: DeploymentStatus; createdAt: string } | null }>
  }>
}

export interface LogLine {
  timestamp: string
  message: string
  severity: string | null
}

export interface HttpLogLine {
  timestamp: string
  method: string
  path: string
  host: string
  httpStatus: number
  totalDuration: number
  srcIp: string
  requestId: string
  edgeRegion: string
}

export type Measurement = 'CPU_USAGE' | 'MEMORY_USAGE_GB' | 'NETWORK_RX_GB' | 'NETWORK_TX_GB' | 'DISK_USAGE_GB'

export interface MetricsResult {
  measurement: Measurement
  values: { ts: number; value: number }[]
}

/** Where a QuadFlow project points in Railway (`ctx.storage` key `link`, project scope). */
export interface ProjectLink {
  projectId: string
  projectName: string
  environmentId?: string
  serviceId?: string
}
