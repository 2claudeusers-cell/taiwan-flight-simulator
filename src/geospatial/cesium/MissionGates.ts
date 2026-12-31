import {
  BoundingSphere, Cartesian3, Color, ComponentDatatype, Geometry, GeometryAttribute, GeometryInstance, Material,
  MaterialAppearance, Matrix4, Primitive, PrimitiveType, Transforms,
} from 'cesium';
import type { GeometryAttributes, Scene } from 'cesium';

export interface GateShape {
  /** Radians, metres above sea level. */
  lat: number;
  lon: number;
  alt: number;
  radius: number;
  /** Direction of flight through the ring (rad). */
  heading: number;
}

const AROUND = 72, TUBE = 10;

/** Ring in metres (east, north, up) facing `heading`. */
function ring(radius: number, heading: number): Geometry {
  const tube = radius * 0.035;
  const s = Math.sin(heading), c = Math.cos(heading);
  const position: number[] = [], normal: number[] = [], indices: number[] = [];
  for (let i = 0; i <= AROUND; i++) {
    const a = (i / AROUND) * 2 * Math.PI;
    for (let j = 0; j <= TUBE; j++) {
      const b = (j / TUBE) * 2 * Math.PI;
      // Across the ring's plane, and along the direction of flight.
      const side = Math.cos(b) * Math.cos(a), up = Math.cos(b) * Math.sin(a), ahead = Math.sin(b);
      const n = [side * c + ahead * s, -side * s + ahead * c, up];
      normal.push(...n);
      position.push(radius * Math.cos(a) * c + n[0] * tube, -radius * Math.cos(a) * s + n[1] * tube, radius * Math.sin(a) + n[2] * tube);
      if (i === AROUND || j === TUBE) continue;
      const p = i * (TUBE + 1) + j, q = p + TUBE + 1;
      indices.push(p, q, p + 1, p + 1, q, q + 1);
    }
  }
  const attribute = (values: Float32Array | Float64Array, componentDatatype: ComponentDatatype) =>
    new GeometryAttribute({ values, componentsPerAttribute: 3, componentDatatype });
  return new Geometry({
    attributes: {
      position: attribute(new Float64Array(position), ComponentDatatype.DOUBLE),
      normal: attribute(new Float32Array(normal), ComponentDatatype.FLOAT),
    } as unknown as GeometryAttributes,
    indices: new Uint16Array(indices),
    primitiveType: PrimitiveType.TRIANGLES,
    boundingSphere: BoundingSphere.fromVertices(position),
  });
}

/** Rings of the current mission, drawn in the world so that hills and buildings hide them correctly. */
export class MissionGates {
  private rings: Primitive[] = [];
  private readonly current = Material.fromType('Color', { color: Color.fromCssColorString('#ffb52e') });
  private readonly later = Material.fromType('Color', { color: Color.fromCssColorString('#e8eef0') });

  constructor(private readonly scene: Scene) {}

  set(gates: GateShape[]) {
    for (const r of this.rings) this.scene.primitives.remove(r);
    this.rings = gates.map((g) => this.scene.primitives.add(new Primitive({
      geometryInstances: new GeometryInstance({ geometry: ring(g.radius, g.heading) }),
      modelMatrix: Transforms.eastNorthUpToFixedFrame(Cartesian3.fromRadians(g.lon, g.lat, g.alt), undefined, new Matrix4()),
      appearance: new MaterialAppearance({
        material: this.later, flat: true, translucent: false, closed: false, materialSupport: MaterialAppearance.MaterialSupport.BASIC,
      }),
      asynchronous: false,
      compressVertices: false,
    })));
    this.setCurrent(0);
  }

  /** Shows the gate to fly through now and the one after it. */
  setCurrent(index: number) {
    this.rings.forEach((r, i) => {
      r.show = i === index || i === index + 1;
      (r.appearance as MaterialAppearance).material = i === index ? this.current : this.later;
    });
  }
}
