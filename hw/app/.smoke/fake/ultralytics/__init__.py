"""CPU stand-in for ultralytics.YOLO used only by the B11 smoke test (deterministic boxes per image)."""
import hashlib, time


class _T:
    def __init__(self, v): self.v = v
    def item(self): return self.v
    def tolist(self): return list(self.v)


class _Box:
    def __init__(self, c, conf, xyxy):
        self.cls, self.conf, self.xyxy = _T(float(c)), _T(conf), [_T(xyxy)]


class _Res:
    def __init__(self, boxes): self.boxes = boxes


class YOLO:
    def __init__(self, path):
        self.path = path
        self.names = {0: "coca-cola", 1: "fanta", 2: "sprite"}

    def predict(self, imgs, imgsz=640, conf=0.25, iou=0.7, verbose=False):
        out = []
        for im in imgs:
            h = hashlib.sha256(im.tobytes()[:4096] + self.path.encode()).digest()
            boxes = []
            for i in range(10 + h[0] % 20):
                c = round(0.05 + (h[i % 32] / 255) * 0.9, 6)
                if c >= conf:
                    boxes.append(_Box(i % 3, c, [10.0 * i, 20.0, 10.0 * i + 50.5, 120.25]))
            out.append(_Res(boxes))
        time.sleep(0.01 * len(imgs))
        return out
