/** Every model of street furniture on one sheet, with a person of 1.75 m next to it, to look over with common sense. Opened by a browser. */
import * as THREE from "three";
import { furniture, MODEL_NAMES } from "../template/game/client/furniture.ts";

export function models(canvas: HTMLCanvasElement, labels: HTMLElement, across = 9, only = "") {
  const names = MODEL_NAMES.filter((n) => n.includes(only));
  const r = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true }), w = innerWidth, h = innerHeight, rows = Math.ceil(names.length / across), cw = w / across, ch = h / rows;
  r.setSize(w, h, false); r.setScissorTest(true); r.setClearColor("#cfd8dc");
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true }), person = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 1.35, 4, 8).translate(0, 0.875, 0), new THREE.MeshLambertMaterial({ color: "#d05050" }));
  names.forEach((name, i) => {
    const scene = new THREE.Scene(), g = furniture(name)!; g.computeBoundingSphere(); g.computeBoundingBox();
    const box = g.boundingBox!, size = Math.max(1.1, g.boundingSphere!.radius), cam = new THREE.PerspectiveCamera(30, cw / ch, 0.1, 100), mid = box.getCenter(new THREE.Vector3());
    scene.add(new THREE.HemisphereLight("#ffffff", "#8a8478", 2.2)); const sun = new THREE.DirectionalLight("#fff4e0", 2.4); sun.position.set(4, 7, 5); scene.add(sun);
    scene.add(new THREE.Mesh(g, mat)); const floor = new THREE.Mesh(new THREE.PlaneGeometry(30, 30).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: "#9fa79a" })); scene.add(floor);
    person.position.set(box.min.x - 0.5, 0, mid.z); scene.add(person);
    cam.position.set(mid.x + size * 2.1, mid.y + size * 1.3 + 0.5, mid.z + size * 3.9); cam.lookAt(mid.x, mid.y * 0.9, mid.z);
    const x = (i % across) * cw, y = Math.floor(i / across) * ch; r.setViewport(x, h - y - ch, cw, ch); r.setScissor(x, h - y - ch, cw, ch); r.render(scene, cam);
    const t = document.createElement("span"); t.textContent = name; t.style.cssText = `position:absolute;left:${x + 5}px;top:${y + 3}px`; labels.append(t);
  });
}
