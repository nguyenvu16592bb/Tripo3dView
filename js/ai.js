// AI generation (Tripo / Meshy / Hunyuan3D via backend proxy) + rule-based assistant
import { S, $, $$, log, toast, esc, confirmBox, job, sleep } from './core.js';
import { BE, api } from './blender.js';

let prov = 'meshy', style = 'stylized';
export function initAI(loadFromWorkspace) {
  $$('#aiProv button').forEach(b => b.onclick = () => { $$('#aiProv button').forEach(x => x.classList.toggle('on', x === b)); prov = b.dataset.p; aiStatus(); });
  $$('#aiStyle button').forEach(b => b.onclick = () => { $$('#aiStyle button').forEach(x => x.classList.toggle('on', x === b)); style = b.dataset.s; });
  $('#aiGen').onclick = () => generate(loadFromWorkspace);
}
export function aiStatus() {
  const el = $('#aiState'); const env = { meshy: 'MESHY_API_KEY', hunyuan: 'HUNYUAN_URL (server Hunyuan3D-2 local)' }[prov];
  if (!BE.ok) { el.className = 'note warn'; el.textContent = 'AI: chưa kết nối backend. Không có kết quả giả — cần chạy backend/server.py.'; $('#aiGen').disabled = true; return; }
  const ok = BE.st?.ai?.[prov]; el.className = 'note ' + (ok ? 'ok' : 'warn');
  el.textContent = ok ? `${prov}: đã cấu hình — sẵn sàng gọi API thật (tốn credit của bạn).` : `${prov}: chưa cấu hình. Đặt biến môi trường ${env} rồi khởi động lại backend.`;
  $('#aiGen').disabled = !ok;
}
async function generate(loadFromWorkspace) {
  const prompt = $('#aiPrompt').value.trim(); const f = $('#aiImage').files[0];
  if (!prompt && !f) return toast('Nhập prompt hoặc chọn ảnh');
  let image = null; if (f) image = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(f); });
  const ok = await confirmBox('Gửi yêu cầu tạo model?', `<p>Nhà cung cấp: <b>${prov}</b><br>Prompt: ${esc(prompt || '(ảnh)')}<br>Style: ${style}, texture ${$('#aiTexRes').value}</p><p class="note warn">Lệnh này gọi API thật và có thể tốn credit.</p>`);
  if (!ok) return;
  const J = job('AI ' + prov);
  try {
    const r = await api('/api/ai/generate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ provider: prov, prompt, image, style, texture_resolution: +$('#aiTexRes').value, auto_mesh: $('#aiAutoMesh').checked }) });
    log(`AI ${prov} task ${r.task_id}`, 'i');
    for (let i = 0; i < 900; i++) {
      await sleep(3000); const t = await api(`/api/ai/task?provider=${prov}&id=${encodeURIComponent(r.task_id)}`);
      J.set((t.progress || 0) / 100, t.status);
      if (t.status === 'done') { J.done('đã tải ' + t.file); await loadFromWorkspace(t.file); return; }
      if (t.status === 'failed') throw new Error(t.error || 'thất bại');
    }
    throw new Error('Quá thời gian chờ');
  } catch (e) { J.fail(e); toast('AI: ' + e.message, 'err'); }
}

// ---------- Rule-based assistant (NOT an LLM) ----------
const RULES = [
  { re: /auto.?rig|tự.*rig|gắn xương|rig/i, step: c => ({ id: 'autorig', text: `Auto-Rig heuristic (${/chibi/i.test(c) ? 'chibi' : 'người lớn'})`, arg: /chibi/i.test(c) ? 'chibi' : 'adult' }) },
  { re: /đồng bộ|gộp.*(tripo|meshy|hunyuan)|sync/i, step: () => ({ id: 'sync', text: 'Đồng bộ Tripo/Meshy/Hunyuan vào khung Mixamo chuẩn 🔒' }) },
  { re: /kiểm tra khoá|khoá|lock/i, step: () => ({ id: 'verifylock', text: 'Kiểm tra file Mixamo chuẩn không đổi' }) },
  { re: /mượt trọng số|smooth weight/i, step: () => ({ id: 'smoothw', text: 'Làm mượt trọng số theo topo' }) },
  { re: /mixamo|đổi tên xương|rename/i, step: () => ({ id: 'rename', text: 'Đổi tên xương theo chuẩn Mixamo', arg: 'mixamo' }) },
  { re: /kiểm tra xương|validate|lỗi xương/i, step: () => ({ id: 'validate', text: 'Kiểm tra xương & trọng số' }) },
  { re: /normali[sz]e|chuẩn hoá|chuẩn hóa/i, step: () => ({ id: 'normalize', text: 'Normalize All weights' }) },
  { re: /mirror|đối xứng/i, step: () => ({ id: 'mirror', text: 'Mirror weights trái → phải' }) },
  { re: /quaternion|lật|flip/i, step: () => ({ id: 'cont', text: 'Sửa đảo dấu quaternion (bản mới)' }) },
  { re: /rung|giật|jitter|mượt|smooth/i, step: () => ({ id: 'smooth', text: 'Làm mượt clip (bản mới, giữ bản gốc)' }) },
  { re: /loop|lặp/i, step: () => ({ id: 'loop', text: 'Loop blend 6 frame (bản mới)' }) },
  { re: /xuyên đất|chạm đất|ground|lơ lửng/i, step: () => ({ id: 'ground', text: 'Ground fix hips (bản mới)' }) },
  { re: /kiểm tra anim|phân tích|analy/i, step: () => ({ id: 'analyze', text: 'Phân tích clip đang chọn' }) },
  { re: /giảm poly|decimate|retopo/i, step: c => ({ id: 'decimate', text: 'Giảm poly còn ' + ((c.match(/(\d+)\s*%/) || [0, 50])[1]) + '%', arg: +((c.match(/(\d+)\s*%/) || [0, 50])[1]) / 100 }) },
  { re: /uv/i, step: () => ({ id: 'uv', text: 'Chiếu UV box' }) },
  { re: /retarget/i, step: () => ({ id: 'retarget', text: 'Retarget clip đang chọn → model' }) },
  { re: /xuất|export/i, step: c => { const f = (c.match(/\b(glb|fbx|obj|bvh|usdz|stl)\b/i) || [0, 'glb'])[1].toLowerCase(); return { id: 'export', text: 'Xuất ' + f.toUpperCase(), arg: f }; } },
];
/** Plan with Claude via backend when ANTHROPIC_API_KEY is set; otherwise (or on error) rule-based. Always previewed + confirmed. */
export async function planSmart(text) {
  if (BE.ok && BE.st?.ai?.llm) { try { const r = await api('/api/ai/assist', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) });
      if (r.steps?.length) return { steps: r.steps.map(s => ({ id: s.id, arg: s.id === 'decimate' ? +s.arg || 0.5 : s.arg, text: s.text || s.id })), by: 'Claude API (' + r.model + ')' }; } catch (e) { log('Trợ lý Claude lỗi, dùng luật: ' + e.message, 'w'); } }
  return { steps: plan(text), by: 'luật từ khoá (không phải LLM)' };
}
export function plan(text) {
  const parts = text.split(/[,;]|\s+(?:rồi|sau đó|then|and|và)\s+/i).map(s => s.trim()).filter(Boolean);
  const steps = []; for (const p of parts) for (const r of RULES) if (r.re.test(p)) { steps.push(r.step(p)); break; }
  return steps;
}
export function renderPlan(steps, exec, by = '') {
  const box = $('#asPlan');
  if (!steps.length) { box.innerHTML = '<div class="note warn">Không hiểu yêu cầu. Từ khoá hỗ trợ: auto rig, chibi, mixamo, kiểm tra xương, normalize, mirror, rung/mượt, loop, chạm đất, quaternion, giảm poly 30%, uv, retarget, xuất glb/fbx/bvh.</div>'; return; }
  box.innerHTML = `<div class="note">Kế hoạch${by ? ' · ' + esc(by) : ''} (xem trước — chưa thay đổi dữ liệu):</div><ol>${steps.map(s => `<li>${esc(s.text)}</li>`).join('')}</ol><div class="row"><button id="asRun" class="primary">Xác nhận chạy</button><button id="asCancel">Huỷ</button></div>`;
  $('#asCancel').onclick = () => box.innerHTML = '';
  $('#asRun').onclick = async () => { box.innerHTML = '<div class="note">Đang chạy… (mỗi bước có thể Ctrl+Z)</div>'; for (const s of steps) { try { await exec(s); log('Trợ lý: ✓ ' + s.text, 'o'); } catch (e) { log('Trợ lý: ✖ ' + s.text + ' — ' + e.message, 'e'); box.innerHTML += `<div class="note err">Dừng ở bước: ${esc(s.text)} — ${esc(e.message)}</div>`; return; } } box.innerHTML += '<div class="note ok">Hoàn tất.</div>'; };
}
