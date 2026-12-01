// AI 생성기와 중복 검사가 공유하는 기존 목록. 한 번에 한 ID만 바꿔요.
(function () {
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('keyword-tool-source-catalog') : null;
  const notify = (detail) => window.dispatchEvent(new CustomEvent('sources-changed', { detail }));
  if (channel) channel.onmessage = () => notify('other-window');
  async function request(path, body) {
    const res = await fetch('/api/sources' + path, body === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    const json = await res.json();
    if (!res.ok || json.error) throw Object.assign(new Error(json.error || '기존 목록을 처리하지 못했어요.'), { status: res.status });
    return json;
  }
  window.SourceCatalog = {
    read: () => request(''),
    publish(detail) { notify(detail); channel?.postMessage('changed'); },
    async change(op, body, screen) {
      const result = await request('/' + op, body);
      this.publish(screen);
      return result;
    },
    add(name, keywords, screen) { return this.change('append', { id: crypto.randomUUID(), name: String(name).trim().slice(0, 80), keywords }, screen); },
  };
})();
