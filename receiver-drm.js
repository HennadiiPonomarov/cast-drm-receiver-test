var __defProp = Object.defineProperty;
var __defProps = Object.defineProperties;
var __getOwnPropDescs = Object.getOwnPropertyDescriptors;
var __getOwnPropSymbols = Object.getOwnPropertySymbols;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __propIsEnum = Object.prototype.propertyIsEnumerable;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __spreadValues = (a, b) => {
  for (var prop in b || (b = {}))
    if (__hasOwnProp.call(b, prop))
      __defNormalProp(a, prop, b[prop]);
  if (__getOwnPropSymbols)
    for (var prop of __getOwnPropSymbols(b)) {
      if (__propIsEnum.call(b, prop))
        __defNormalProp(a, prop, b[prop]);
    }
  return a;
};
var __spreadProps = (a, b) => __defProps(a, __getOwnPropDescs(b));
var __async = (__this, __arguments, generator) => {
  return new Promise((resolve, reject) => {
    var fulfilled = (value) => {
      try {
        step(generator.next(value));
      } catch (e) {
        reject(e);
      }
    };
    var rejected = (value) => {
      try {
        step(generator.throw(value));
      } catch (e) {
        reject(e);
      }
    };
    var step = (x) => x.done ? resolve(x.value) : Promise.resolve(x.value).then(fulfilled, rejected);
    step((generator = generator.apply(__this, __arguments)).next());
  });
};
(function(root) {
  "use strict";
  const failure = (code, status = 0) => Object.assign(new Error(code), { code, status });
  function endpoint(raw, allowed) {
    if (typeof raw !== "string" || raw !== raw.trim() || /\s|[\x00-\x1f\x7f\\]/.test(raw)) throw failure("DRM_ENDPOINT_INVALID");
    let u;
    try {
      u = new URL(raw);
    } catch (e) {
      throw failure("DRM_ENDPOINT_INVALID");
    }
    if (u.protocol !== "https:" || u.username || u.password || u.hash || allowed !== void 0 && (!Array.isArray(allowed) || !allowed.includes(u.origin))) throw failure("DRM_ENDPOINT_INVALID");
    return u.href;
  }
  function config(data, origins = {}) {
    if (data.licenseHeaders != null && (typeof data.licenseHeaders !== "object" || Array.isArray(data.licenseHeaders) || Object.keys(data.licenseHeaders).length)) throw failure("DRM_LICENSE_HEADERS_UNSUPPORTED");
    return {
      licenseUrl: data.licenseUrl == null ? void 0 : endpoint(data.licenseUrl, origins.license),
      certificateUrl: data.certificateUrl == null ? void 0 : endpoint(data.certificateUrl, origins.certificate)
    };
  }
  const options = (signal) => ({ signal, credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", cache: "no-store" });
  const cancelError = () => failure("DRM_CANCELLED");
  function wait(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal.aborted) return reject(cancelError());
      const cancel = () => {
        clearTimeout(timer);
        reject(cancelError());
      };
      const timer = setTimeout(() => {
        signal.removeEventListener("abort", cancel);
        resolve();
      }, ms);
      signal.addEventListener("abort", cancel, { once: true });
    });
  }
  function retryAfterMs(value, now) {
    if (!value) return 0;
    if (/^\d+$/.test(value)) return Number(value) * 1e3;
    const date = Date.parse(value);
    return Number.isFinite(date) ? Math.max(0, date - now) : 0;
  }
  function bounded(signal, ms, timeoutCode, run) {
    return __async(this, null, function* () {
      if (signal == null ? void 0 : signal.aborted) throw cancelError();
      const ctl = new AbortController();
      let timer, cancel;
      const interrupted = new Promise((_, reject) => {
        cancel = () => {
          reject(cancelError());
          ctl.abort();
        };
        timer = setTimeout(() => {
          reject(failure(timeoutCode));
          ctl.abort();
        }, ms);
      });
      signal == null ? void 0 : signal.addEventListener("abort", cancel, { once: true });
      try {
        return yield Promise.race([run(ctl.signal), interrupted]);
      } finally {
        clearTimeout(timer);
        signal == null ? void 0 : signal.removeEventListener("abort", cancel);
      }
    });
  }
  function discard(stream) {
    var _a;
    try {
      Promise.resolve((_a = stream == null ? void 0 : stream.cancel) == null ? void 0 : _a.call(stream)).catch(() => {
      });
    } catch (e) {
    }
  }
  function binary(res, signal, kind, limit) {
    return __async(this, null, function* () {
      var _a, _b, _c, _d, _e, _f;
      const invalid = () => failure(kind + "_INVALID", res.status);
      const type = (_b = (_a = res.headers) == null ? void 0 : _a.get("Content-Type")) == null ? void 0 : _b.split(";")[0].trim();
      if (Number((_c = res.headers) == null ? void 0 : _c.get("Content-Length")) > limit || /(?:^|[+/])(?:html|json|xml)$/i.test(type)) {
        discard(res.body);
        throw invalid();
      }
      const reader = (_e = (_d = res.body) == null ? void 0 : _d.getReader) == null ? void 0 : _e.call(_d);
      if (!reader) {
        discard(res.body);
        throw kind === "DRM_CERTIFICATE" ? failure("DRM_CERTIFICATE_STREAM_UNAVAILABLE") : invalid();
      }
      const cancel = () => discard(reader);
      signal.addEventListener("abort", cancel, { once: true });
      let out = new Uint8Array(4096), total = 0, done = false;
      try {
        for (; ; ) {
          const chunk = yield reader.read();
          if (signal.aborted) throw cancelError();
          if (chunk.done) {
            done = true;
            break;
          }
          const size = total + chunk.value.byteLength;
          if (size > limit) throw kind === "DRM_CERTIFICATE" ? failure("DRM_CERTIFICATE_TOO_LARGE") : invalid();
          if (size > out.length) {
            const next = new Uint8Array(Math.min(limit, Math.max(size, 2 * out.length)));
            next.set(out);
            out = next;
          }
          out.set(chunk.value, total);
          total = size;
        }
        if (!total) throw invalid();
        return out.slice(0, total);
      } finally {
        signal.removeEventListener("abort", cancel);
        if (!done && !signal.aborted) cancel();
        (_f = reader.releaseLock) == null ? void 0 : _f.call(reader);
      }
    });
  }
  function license(url, challenge, {
    signal,
    report = () => {
    },
    fetchFn = fetch,
    now = Date.now,
    sleep = wait,
    random = Math.random,
    attemptMs = 6e3,
    budgetMs = 18e3
  } = {}) {
    var _a;
    url = endpoint(url, (_a = root.SweetReceiverDrmOrigins) == null ? void 0 : _a.license);
    const owner = new AbortController();
    const abort = () => owner.abort();
    if (signal == null ? void 0 : signal.aborted) abort();
    else signal == null ? void 0 : signal.addEventListener("abort", abort, { once: true });
    const op = { readyState: 1, status: 0, abort, promise: null };
    op.promise = (() => __async(null, null, function* () {
      const end = now() + budgetMs;
      for (let attempt = 1; attempt <= 3; attempt++) {
        if (owner.signal.aborted) throw cancelError();
        const remaining = end - now();
        if (remaining <= 0) throw failure("DRM_LICENSE_TIMEOUT");
        let delayHint = 0, reason;
        op.status = 0;
        try {
          report("start", op);
          const bytes = yield bounded(owner.signal, Math.min(attemptMs, remaining), "DRM_LICENSE_TIMEOUT", (active) => __async(null, null, function* () {
            var _a2;
            const res = yield fetchFn(url, __spreadProps(__spreadValues({}, options(active)), { method: "POST", body: challenge }));
            if (active.aborted) {
              discard(res.body);
              throw cancelError();
            }
            op.status = res.status;
            if (res.status === 200) return binary(res, active, "DRM_LICENSE", 1024 * 1024);
            delayHint = retryAfterMs((_a2 = res.headers) == null ? void 0 : _a2.get("Retry-After"), now());
            reason = failure("DRM_LICENSE_HTTP_" + res.status, res.status);
            discard(res.body);
          }));
          if (owner.signal.aborted) throw cancelError();
          if (bytes) return bytes.buffer;
        } catch (error) {
          if (owner.signal.aborted) throw cancelError();
          if ((error == null ? void 0 : error.code) === "DRM_LICENSE_INVALID") throw failure("DRM_LICENSE_INVALID", 200);
          reason = failure((error == null ? void 0 : error.code) === "DRM_LICENSE_TIMEOUT" ? "DRM_LICENSE_TIMEOUT" : "DRM_LICENSE_NETWORK");
        } finally {
          report("finish", op);
        }
        const status = reason.status;
        const transient = status === 0 || status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
        const delay = Math.max(delayHint, Math.round(500 * 2 ** (attempt - 1) * (1 + random() * 0.25)));
        if (!transient || attempt === 3 || delay >= end - now()) throw reason;
        yield sleep(delay, owner.signal);
      }
    }))().finally(() => {
      op.readyState = 4;
      signal == null ? void 0 : signal.removeEventListener("abort", abort);
    });
    return op;
  }
  function certificate(_0) {
    return __async(this, arguments, function* (url, { signal, fetchFn = fetch, timeoutMs = 8e3 } = {}) {
      var _a;
      url = endpoint(url, (_a = root.SweetReceiverDrmOrigins) == null ? void 0 : _a.certificate);
      return bounded(signal, timeoutMs, "DRM_CERTIFICATE_TIMEOUT", (active) => __async(null, null, function* () {
        const res = yield fetchFn(url, options(active));
        if (active.aborted) {
          discard(res.body);
          throw cancelError();
        }
        if (!res.ok) {
          discard(res.body);
          throw failure("DRM_CERTIFICATE_INVALID");
        }
        return binary(res, active, "DRM_CERTIFICATE", 64 * 1024);
      }));
    });
  }
  const api = Object.freeze({ config, license, certificate });
  root.SweetReceiverDrm = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(globalThis);
