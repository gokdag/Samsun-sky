export type QualityName = 'low' | 'medium' | 'high' | 'ultra';

export interface Quality {
  /** Node split distance in units of node size: drives both geometry and texture detail. */
  lodFactor: number;
  heightLayers: number;
  colorLayers: number;
  detailLayers: number;
  /** Tree draw distances in metres. */
  treeMesh: number;
  treeImpostor: number;
  maxTrees: number;
  buildings: number;
  /** Range factor for reeds and grass; 1 reaches 210 m. */
  undergrowth: number;
  samples: number;
  pixelRatio: number;
  cloudScale: number;
  cloudSteps: number;
  shadowSize: number;
  /** Tree and building shadow map size per cascade. */
  objectShadow: number;
  anisotropy: number;
  /** Rain drops or snow flakes around the rider in the heaviest shower. */
  drops: number;
  /** Range factor for the detail of the crowd in the stadium. */
  crowd: number;
  /** Largest side of the pictures of the statues, pixels. */
  statues: number;
}

export const QUALITY: Record<QualityName, Quality> = {
  low: { lodFactor: 2.2, heightLayers: 160, colorLayers: 160, detailLayers: 80, treeMesh: 60, treeImpostor: 1100, maxTrees: 60000, buildings: 5000, undergrowth: 0.45, samples: 0, pixelRatio: 0.8, cloudScale: 0.25, cloudSteps: 28, shadowSize: 512, objectShadow: 1024, anisotropy: 2, drops: 3500, crowd: 0.6, statues: 1024 },
  medium: { lodFactor: 2.8, heightLayers: 224, colorLayers: 224, detailLayers: 120, treeMesh: 110, treeImpostor: 2000, maxTrees: 140000, buildings: 8000, undergrowth: 0.7, samples: 4, pixelRatio: 1, cloudScale: 0.33, cloudSteps: 40, shadowSize: 1024, objectShadow: 1024, anisotropy: 4, drops: 7000, crowd: 0.85, statues: 1024 },
  high: { lodFactor: 3.6, heightLayers: 310, colorLayers: 310, detailLayers: 184, treeMesh: 170, treeImpostor: 3400, maxTrees: 320000, buildings: 12000, undergrowth: 1, samples: 4, pixelRatio: 1.5, cloudScale: 0.4, cloudSteps: 56, shadowSize: 1024, objectShadow: 2048, anisotropy: 8, drops: 12000, crowd: 1.3, statues: 2048 },
  ultra: { lodFactor: 4.6, heightLayers: 440, colorLayers: 440, detailLayers: 288, treeMesh: 260, treeImpostor: 5200, maxTrees: 700000, buildings: 18000, undergrowth: 1.35, samples: 4, pixelRatio: 2, cloudScale: 0.5, cloudSteps: 88, shadowSize: 2048, objectShadow: 3072, anisotropy: 16, drops: 18000, crowd: 1.6, statues: 2048 },
};
