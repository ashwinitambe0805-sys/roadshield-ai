export type UserRole = 'admin' | 'operator' | 'viewer';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  createdAt: string;
}

export interface NormalizedBox {
  ymin: number;
  xmin: number;
  ymax: number;
  xmax: number;
}

export interface Camera {
  id: string;
  name: string;
  location: string;
  sourceType: 'webcam' | 'rtsp' | 'upload' | 'sample';
  streamUrl: string | null;
  isActive: number;
  isSchoolZone: number;
  schoolZoneId: string | null;
  metersPerPixel: number | null;
  crossingZoneJson: string | null;
  createdAt: string;
}

export interface TrackedDetection {
  objectClass: 'pedestrian' | 'motorcycle' | 'scooter' | 'car' | 'bus' | 'truck';
  confidence: number;
  bbox: NormalizedBox;
  helmetStatus: 'helmet' | 'no_helmet' | 'unclear' | 'not_applicable';
  wrongSide: boolean;
  inCrossingZone: boolean;
  note: string;
  trackId: string;
  centroidX: number;
  centroidY: number;
  vx: number;
  vy: number;
  directionDeg: number | null;
  speedNormPerSec: number;
  speedKmh: number | null;
  observations: number;
  trail: Array<{ x: number; y: number }>;
}

export interface HazardDetection {
  hazardType: 'pothole' | 'obstruction' | 'waterlogging';
  severity: 'LOW' | 'MEDIUM' | 'HIGH';
  confidence: number;
  bbox: NormalizedBox;
  description: string;
}

export interface CollisionRiskEstimate {
  primaryTrackId: string;
  secondaryTrackId: string;
  primaryClass: string;
  secondaryClass: string;
  relativeDistanceNorm: number;
  closingSpeedNorm: number | null;
  estimatedTtcSeconds: number | null;
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  assessment: string;
}

export interface AlertItem {
  id: string;
  cameraId: string;
  cameraName: string;
  location: string;
  alertType: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH';
  dedupeKey: string;
  title: string;
  message: string;
  acknowledged: number;
  acknowledgedBy?: string | null;
  createdAt: string;
}

export interface AnalysisResponse {
  cameraId: string;
  cameraName: string;
  location: string;
  frameIndex: number;
  analyzedAt: string;
  processingMs: number;
  modelUsed: string;
  imageQuality: 'good' | 'moderate' | 'poor';
  sceneSummary: string;
  crossingZone: NormalizedBox | null;
  speedCalibrated: boolean;
  counts: {
    pedestrians: number;
    pedestriansInCrossing: number;
    twoWheelers: number;
    vehicles: number;
    hazards: number;
    highRiskInteractions: number;
    helmetViolations: number;
    wrongSideEvents: number;
  };
  detections: TrackedDetection[];
  hazards: HazardDetection[];
  collisionRisks: CollisionRiskEstimate[];
  alertsEmitted: AlertItem[];
}

export interface UnifiedIncident {
  id: string;
  eventType: 'collision_risk' | 'traffic_violation' | 'road_hazard';
  subType: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH';
  status: string;
  cameraId: string;
  cameraName: string;
  location: string;
  summary: string;
  confidence: number | null;
  trackRef: string | null;
  reviewedBy: string | null;
  notes: string | null;
  createdAt: string;
}

export interface DashboardData {
  metrics: {
    pedestrians: number;
    twoWheelers: number;
    vehicles: number;
    highRiskEvents: number;
    collisionWarnings: number;
    helmetViolations: number;
    wrongSideViolations: number;
    roadHazards: number;
    openHazards: number;
    activeCameras: number;
    totalAlerts: number;
    unacknowledgedAlerts: number;
    totalDetections: number;
  };
  riskDistribution: {
    LOW: number;
    MEDIUM: number;
    HIGH: number;
  };
  dailyTrends: Array<{
    date: string;
    collisions: number;
    violations: number;
    hazards: number;
    detections: number;
  }>;
  weeklyTrends: Array<{
    label: string;
    incidents: number;
  }>;
  classBreakdown: Array<{ vehicleType: string; count: number }>;
  hazardBreakdown: Array<{ hazardType: string; count: number }>;
  recentIncidents: UnifiedIncident[];
}

export interface ViolationRow {
  id: string;
  cameraId: string;
  cameraName: string;
  location: string;
  violationType: 'helmet_non_compliance' | 'wrong_side_driving';
  trackId: string | null;
  vehicleType: string;
  confidence: number;
  imageQualityNote: string | null;
  severity: 'LOW' | 'MEDIUM' | 'HIGH';
  reviewStatus: 'pending_review' | 'confirmed' | 'rejected' | 'resolved';
  reviewedBy: string | null;
  reviewNotes: string | null;
  createdAt: string;
}

export interface HazardRow {
  id: string;
  cameraId: string;
  cameraName: string;
  location: string;
  hazardType: 'pothole' | 'obstruction' | 'waterlogging';
  severity: 'LOW' | 'MEDIUM' | 'HIGH';
  confidence: number;
  bboxJson: string;
  description: string | null;
  status: 'reported' | 'verified' | 'in_progress' | 'resolved';
  updatedBy: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SchoolZoneDetail {
  id: string;
  name: string;
  location: string;
  speedLimitKmh: number;
  maxPedestriansThreshold: number;
  maxVehiclesThreshold: number;
  activeHours: string;
  isActive: number;
  cameras: Array<{ id: string; name: string; location: string; isActive: number }>;
  stats: {
    pedestrians: number;
    pedestriansInCrossing: number;
    unsafeInteractions: number;
    vehicles: number;
    highRiskEvents: number;
    alerts: number;
  };
  recentAlerts: AlertItem[];
}

export interface RiskThresholds {
  highRiskTtcSeconds: number;
  mediumRiskTtcSeconds: number;
  highRiskDistanceNorm: number;
  mediumRiskDistanceNorm: number;
  alertCooldownSeconds: number;
  schoolZoneMaxPedestriansAlert: number;
  schoolZoneMaxVehiclesAlert: number;
}

export type ActiveTab =
  | 'overview'
  | 'monitor'
  | 'incidents'
  | 'school-zone'
  | 'hazards-violations'
  | 'alerts-admin';
