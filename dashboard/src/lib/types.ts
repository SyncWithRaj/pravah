export interface User {
  id: string;
  role: 'USER' | 'STREAMER' | 'ADMIN' | 'VIEWER';
  email: string;
  username: string;
}
export interface Version {
  id: string;
  versionNumber: number;
  size: string;
  createdAt: string;
  checksum: string;
  isCompressed: boolean;
}
export interface Asset {
  replications?: { edgeNodeId: string; status: string }[];
  id: string;
  name: string;
  mimeType: string;
  createdAt: string;
  totalSize: string;
  currentVersionId?: string;
  currentVersion?: Pick<Version, 'size' | 'versionNumber' | 'createdAt'>;
  status: string;
  totalChunks: number;
  uploadedChunks: number;
}
export interface Catalog {
  data: Asset[];
  meta: { total: number; page: number; totalPages: number };
}
export interface Edge {
  id: string;
  name: string;
  region: string;
  latitude: number;
  longitude: number;
  status: string;
  lastHeartbeat?: string;
  missedCycles: number;
  endpointUrl: string;
}
export interface Nodes {
  nodes: Edge[];
  healthy: number;
  total: number;
  down: number;
  degraded: number;
}
export interface Job {
  id: string;
  fileId: string;
  edgeNodeId: string;
  edgeNodeName?: string;
  status: string;
  attempts: number;
  lastError?: string;
  deadLetterAt?: string;
  updatedAt: string;
  fileName?: string;
  deadLetterReason?: string;
}
export interface Jobs {
  jobs: Job[];
  totalJobs: number;
  pending: number;
  inProgress: number;
  failed: number;
  completed: number;
}
export interface Sample {
  at: number;
  bandwidthBps: number;
  totalBytesDelivered: number;
  requestsPerSecond: number;
  totalHits: number;
  totalMisses: number;
}
export interface Payloads {
  'cache.access': {
    eventType: 'hit' | 'miss' | 'peer_fill';
    bytesServed: number;
    downloadLatencyMs: number;
    edgeId?: string;
    region?: string;
    fileId: string;
  };
  'upload.progress': {
    fileId: string;
    chunkIndex: number;
    totalChunks: number;
  };
  'edge.health_changed': {
    edgeId: string;
    oldStatus: string;
    newStatus: string;
  };
  'dlq.alert': { fileId: string; edgeNodeId: string; attempts: number };
  'replication.status': {
    fileId: string;
    edgeNodeId: string;
    status: string;
    attempts: number;
  };
  'replication.repaired': {
    fileId: string;
    deadNodeId: string;
    replacementNodeId: string;
  };
  'cache.invalidated': { fileId: string };
}
export interface Activity {
  at: number;
  type: keyof Payloads;
  file?: string;
  edge?: string;
  description: string;
  severity: 'info' | 'warning' | 'critical';
  details: unknown;
  latency?: number;
}
