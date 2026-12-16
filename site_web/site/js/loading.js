// HTTP 오류와 네트워크·파싱 오류에 요청한 파일명을 함께 전달한다.
export async function asset(file, read) {
  try { return await read(); }
  catch (cause) { throw Object.assign(new Error(file, { cause }), { file }); }
}

export function readJSON(file) {
  return asset(file, async () => {
    const response = await fetch('assets/data/' + file);
    if (!response.ok) throw Error('HTTP ' + response.status);
    return response.json();
  });
}

export function retry(button, message) {
  button.textContent = message + ' · 다시 시도';
  button.onclick = () => location.reload();
  button.disabled = false;
}
