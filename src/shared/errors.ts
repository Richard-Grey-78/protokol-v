export class UnsafeStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeStateError";
  }
}

export class NotImplementedFeatureError extends Error {
  constructor(feature: string) {
    super(`Feature not implemented: ${feature}`);
    this.name = "NotImplementedFeatureError";
  }
}
