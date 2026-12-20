import { getGeminiClient } from './geminiClient.ts';
import type { NormalizedBox } from '../database/repositories.ts';

export type ObjectClass =
  | 'pedestrian'
  | 'motorcycle'
  | 'scooter'
  | 'car'
  | 'bus'
  | 'truck';

export type HelmetStatus = 'helmet' | 'no_helmet' | 'unclear' | 'not_applicable';

export type HazardType = 'pothole' | 'obstruction' | 'waterlogging';

export interface RawObjectDetection {
  objectClass: ObjectClass;
  confidence: number;
  bbox: NormalizedBox;
  helmetStatus: HelmetStatus;
  wrongSide: boolean;
  inCrossingZone: boolean;
  note: string;
}

export interface RawHazardDetection {
  hazardType: HazardType;
  severity: 'LOW' | 'MEDIUM' | 'HIGH';
  confidence: number;
  bbox: NormalizedBox;
  description: string;
}

export interface FrameDetectionResult {
  objects: RawObjectDetection[];
  hazards: RawHazardDetection[];
  sceneSummary: string;
  imageQuality: 'good' | 'moderate' | 'poor';
  modelUsed: string;
}

const DETECTION_SCHEMA = {
  type: 'object',
  properties: {
    sceneSummary: {
      type: 'string',
      description: 'Concise factual summary of visible road activity, weather/lighting, and potential safety concerns.',
    },
    imageQuality: {
      type: 'string',
      enum: ['good', 'moderate', 'poor'],
      description: 'Overall visual clarity for helmet and hazard assessment.',
    },
    objects: {
      type: 'array',
      description: 'Visible pedestrians and vehicles in the frame. Use normalized coordinates from 0 to 1000.',
      items: {
        type: 'object',
        properties: {
          objectClass: {
            type: 'string',
            enum: ['pedestrian', 'motorcycle', 'scooter', 'car', 'bus', 'truck'],
          },
          confidence: {
            type: 'number',
            description: 'Estimated visual confidence between 0.0 and 1.0.',
          },
          ymin: { type: 'number' },
          xmin: { type: 'number' },
          ymax: { type: 'number' },
          xmax: { type: 'number' },
          helmetStatus: {
            type: 'string',
            enum: ['helmet', 'no_helmet', 'unclear', 'not_applicable'],
            description: 'For motorcycle/scooter riders: helmet, no_helmet, or unclear if resolution/angle prevents verification. Use not_applicable for pedestrians and 4-wheel vehicles.',
          },
          wrongSide: {
            type: 'boolean',
            description: 'True only if road arrows, median, or opposing lane orientation clearly indicate this vehicle is traveling against traffic direction.',
          },
          inCrossingZone: {
            type: 'boolean',
            description: 'True if this pedestrian appears to be on or immediately beside a painted zebra crosswalk or pedestrian crossing.',
          },
          note: {
            type: 'string',
            description: 'Short factual descriptor (e.g., rider without helmet, student crossing crosswalk).',
          },
        },
        required: [
          'objectClass',
          'confidence',
          'ymin',
          'xmin',
          'ymax',
          'xmax',
          'helmetStatus',
          'wrongSide',
          'inCrossingZone',
          'note',
        ],
      },
    },
    hazards: {
      type: 'array',
      description: 'Visible physical road surface hazards only.',
      items: {
        type: 'object',
        properties: {
          hazardType: {
            type: 'string',
            enum: ['pothole', 'obstruction', 'waterlogging'],
          },
          severity: {
            type: 'string',
            enum: ['LOW', 'MEDIUM', 'HIGH'],
          },
          confidence: { type: 'number' },
          ymin: { type: 'number' },
          xmin: { type: 'number' },
          ymax: { type: 'number' },
          xmax: { type: 'number' },
          description: { type: 'string' },
        },
        required: ['hazardType', 'severity', 'confidence', 'ymin', 'xmin', 'ymax', 'xmax', 'description'],
      },
    },
  },
  required: ['sceneSummary', 'imageQuality', 'objects', 'hazards'],
} as const;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function sanitizeBox(ymin: number, xmin: number, ymax: number, xmax: number): NormalizedBox {
  const top = clamp(Math.round(Math.min(ymin, ymax)), 0, 999);
  const bottom = clamp(Math.round(Math.max(ymin, ymax)), top + 1, 1000);
  const left = clamp(Math.round(Math.min(xmin, xmax)), 0, 999);
  const right = clamp(Math.round(Math.max(xmin, xmax)), left + 1, 1000);
  return { ymin: top, xmin: left, ymax: bottom, xmax: right };
}

export function pointInBox(x: number, y: number, box: NormalizedBox): boolean {
  return x >= box.xmin && x <= box.xmax && y >= box.ymin && y <= box.ymax;
}

export async function analyzeRoadFrame(options: {
  base64Image: string;
  mimeType: string;
  cameraCrossingZone?: NormalizedBox | null;
  isSchoolZone?: boolean;
}): Promise<FrameDetectionResult> {
  const ai = getGeminiClient();

  const crossingHint = options.cameraCrossingZone
    ? `A designated crosswalk region is configured at normalized box [ymin=${options.cameraCrossingZone.ymin}, xmin=${options.cameraCrossingZone.xmin}, ymax=${options.cameraCrossingZone.ymax}, xmax=${options.cameraCrossingZone.xmax}].`
    : 'Check for any painted zebra crosswalks in the frame.';

  const schoolHint = options.isSchoolZone
    ? 'This camera monitors a designated school zone. Pay careful attention to pedestrians, students near the roadway, and approaching vehicles.'
    : '';

  const prompt = [
    'Analyze this road/traffic camera frame accurately for road safety monitoring.',
    'Report ONLY clearly visible objects and hazards present in the image. Never invent objects.',
    'Use normalized bounding boxes on a 0..1000 scale (ymin, xmin, ymax, xmax) tightly framing each object.',
    'Limit to the most prominent up to 24 objects (prioritize pedestrians, two-wheelers, vehicles near crosswalks, riders without helmets, or wrong-side vehicles).',
    'For two-wheeler riders (motorcycle or scooter), inspect head/helmet carefully: set helmetStatus to "helmet", "no_helmet", or "unclear" if too small/blurry.',
    'Set wrongSide to true only when lane arrows, medians, or opposing traffic direction clearly show wrong-way travel.',
    'For hazards, detect clearly visible potholes, road obstructions (barriers/cones/debris blocking lanes), and standing rainwater waterlogging.',
    crossingHint,
    schoolHint,
  ]
    .filter(Boolean)
    .join(' ');

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction:
      'You are an objective computer vision traffic safety detector. Return strictly valid JSON matching the requested schema. Estimate bounding boxes precisely and never fabricate detections that are absent from the image.',
    input: [
      {
        type: 'image',
        mime_type: options.mimeType,
        data: options.base64Image,
      },
      {
        type: 'text',
        text: prompt,
      },
    ],
    generation_config: {
      thinking_level: 'low',
    },
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: DETECTION_SCHEMA,
    },
    store: false,
  });

  const rawText = interaction.output_text?.trim();
  if (!rawText) {
    throw new Error('The vision model returned an empty detection response.');
  }

  let parsed: {
    sceneSummary?: string;
    imageQuality?: string;
    objects?: Array<Record<string, unknown>>;
    hazards?: Array<Record<string, unknown>>;
  };

  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Failed to parse structured JSON detection output from the vision model.');
  }

  const validClasses = new Set<ObjectClass>(['pedestrian', 'motorcycle', 'scooter', 'car', 'bus', 'truck']);
  const validHelmets = new Set<HelmetStatus>(['helmet', 'no_helmet', 'unclear', 'not_applicable']);
  const validHazards = new Set<HazardType>(['pothole', 'obstruction', 'waterlogging']);
  const validSeverities = new Set<'LOW' | 'MEDIUM' | 'HIGH'>(['LOW', 'MEDIUM', 'HIGH']);

  const objects: RawObjectDetection[] = (Array.isArray(parsed.objects) ? parsed.objects : [])
    .slice(0, 32)
    .map((item) => {
      const objClass = validClasses.has(item.objectClass as ObjectClass)
        ? (item.objectClass as ObjectClass)
        : 'car';
      const bbox = sanitizeBox(
        Number(item.ymin ?? 0),
        Number(item.xmin ?? 0),
        Number(item.ymax ?? 100),
        Number(item.xmax ?? 100),
      );
      const isTwoWheeler = objClass === 'motorcycle' || objClass === 'scooter';
      const rawHelmet = validHelmets.has(item.helmetStatus as HelmetStatus)
        ? (item.helmetStatus as HelmetStatus)
        : isTwoWheeler
          ? 'unclear'
          : 'not_applicable';

      // Also verify crossing zone overlap mathematically when camera has configured box
      const footX = (bbox.xmin + bbox.xmax) / 2;
      const footY = bbox.ymax;
      const insideConfiguredZone = options.cameraCrossingZone
        ? pointInBox(footX, footY, options.cameraCrossingZone)
        : false;

      return {
        objectClass: objClass,
        confidence: clamp(Number(item.confidence ?? 0.5), 0.1, 0.99),
        bbox,
        helmetStatus: isTwoWheeler ? rawHelmet : 'not_applicable',
        wrongSide: Boolean(item.wrongSide) && objClass !== 'pedestrian',
        inCrossingZone: objClass === 'pedestrian' && (Boolean(item.inCrossingZone) || insideConfiguredZone),
        note: typeof item.note === 'string' ? item.note.slice(0, 140) : '',
      };
    });

  const hazards: RawHazardDetection[] = (Array.isArray(parsed.hazards) ? parsed.hazards : [])
    .slice(0, 16)
    .map((item) => {
      const hType = validHazards.has(item.hazardType as HazardType)
        ? (item.hazardType as HazardType)
        : 'obstruction';
      const sev = validSeverities.has(item.severity as 'LOW' | 'MEDIUM' | 'HIGH')
        ? (item.severity as 'LOW' | 'MEDIUM' | 'HIGH')
        : 'MEDIUM';
      return {
        hazardType: hType,
        severity: sev,
        confidence: clamp(Number(item.confidence ?? 0.5), 0.1, 0.99),
        bbox: sanitizeBox(
          Number(item.ymin ?? 0),
          Number(item.xmin ?? 0),
          Number(item.ymax ?? 100),
          Number(item.xmax ?? 100),
        ),
        description: typeof item.description === 'string' ? item.description.slice(0, 200) : `${hType} detected`,
      };
    });

  const imageQuality =
    parsed.imageQuality === 'good' || parsed.imageQuality === 'poor'
      ? parsed.imageQuality
      : 'moderate';

  return {
    objects,
    hazards,
    sceneSummary:
      typeof parsed.sceneSummary === 'string'
        ? parsed.sceneSummary.slice(0, 320)
        : `Detected ${objects.length} road user(s) and ${hazards.length} hazard(s).`,
    imageQuality,
    modelUsed: 'gemini-helium',
  };
}
