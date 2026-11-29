import { describe, expect, it } from "vitest";
import sharp from "sharp";
import {
  createPublicDerivative,
  hasExifMetadata,
  computeSha256,
} from "@/lib/privacy/image";
import { DERIVATIVE_MAX_WIDTH_PX, DERIVATIVE_TARGET_BYTES } from "../../config/privacy";

describe("G09 privacy image derivative & EXIF stripping", () => {
  it("strips EXIF metadata, resizes to <= 1280px wide, compresses toward <= 150KB, and records source hash", async () => {
    // Create a 1920x1080 JPEG with synthetic EXIF metadata
    const rawWithExif = await sharp({
      create: {
        width: 1920,
        height: 1080,
        channels: 3,
        background: { r: 120, g: 140, b: 160 },
      },
    })
      .jpeg({ quality: 90 })
      .withExif({
        IFD0: {
          Copyright: "Citizen Private Camera",
          Software: "TestPhone 1.0",
        },
      })
      .toBuffer();

    expect(await hasExifMetadata(rawWithExif)).toBe(true);
    const expectedHash = computeSha256(rawWithExif);

    const derivative = await createPublicDerivative(rawWithExif, {
      blurRegions: [{ x: 0.1, y: 0.1, width: 0.25, height: 0.25 }],
    });

    expect(derivative.sourceSha256).toBe(expectedHash);
    expect(derivative.exifStripped).toBe(true);
    expect(await hasExifMetadata(derivative.buffer)).toBe(false);
    expect(derivative.width).toBeLessThanOrEqual(DERIVATIVE_MAX_WIDTH_PX);
    expect(derivative.sizeBytes).toBeLessThanOrEqual(DERIVATIVE_TARGET_BYTES);
    expect(derivative.mimeType).toBe("image/jpeg");
  });
});
