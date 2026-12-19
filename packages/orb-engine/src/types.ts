import type { OrbSignalFrame } from "@heymoss/shared";

export interface OrbThemeConfig {
  accentHue?: number;
  reduceMotion?: boolean;
  eyeTracking?: boolean;
  audioResonance?: boolean;
}

export type OrbRendererType =
  | "webgl2"
  | "canvas2d"
  | "rive"
  | "svg"
  | "lottie";

export type OrbThemeCategory =
  | "organic"
  | "creature"
  | "character"
  | "sci-fi"
  | "light"
  | "eastern"
  | "western"
  | "middle-eastern"
  | "minimal"
  | "artistic";

export interface OrbThemeMetadata {
  readonly id: string;
  readonly name: string;
  readonly chineseName: string;
  readonly description: string;
  readonly rendererType: OrbRendererType;
  readonly badge: string;
  readonly category?: OrbThemeCategory;
}

export interface OrbThemePlugin extends OrbThemeMetadata {
  mount(container: HTMLElement, config?: OrbThemeConfig): void;
  update(signal: OrbSignalFrame): void;
  resize(width: number, height: number, dpr: number): void;
  unmount(): void;
}

export class OrbThemeRegistry {
  private readonly plugins = new Map<string, () => OrbThemePlugin>();

  register(id: string, factory: () => OrbThemePlugin): void {
    this.plugins.set(id, factory);
  }

  unregister(id: string): boolean {
    return this.plugins.delete(id);
  }

  has(id: string): boolean {
    return this.plugins.has(id);
  }

  create(id: string): OrbThemePlugin {
    const factory =
      this.plugins.get(id) ?? this.plugins.get("mist-wisp");
    if (!factory) {
      throw new Error(`Orb theme plugin not found: ${id}`);
    }
    return factory();
  }

  list(): OrbThemeMetadata[] {
    return Array.from(this.plugins.values()).map((factory) => {
      const sample = factory();
      return {
        id: sample.id,
        name: sample.name,
        chineseName: sample.chineseName,
        description: sample.description,
        rendererType: sample.rendererType,
        badge: sample.badge,
        ...(sample.category ? { category: sample.category } : {}),
      };
    });
  }
}
