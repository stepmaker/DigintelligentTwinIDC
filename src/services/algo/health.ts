/** 算法治理启用探测：ALGO_ENABLED=false 时后端不挂载 /api/algo/v1 */
export async function checkAlgoEnabled(): Promise<boolean> {
  try {
    const response = await fetch('/api/algo/v1/health', {
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) return false;
    const payload = await response.json();
    return payload?.success === true;
  } catch {
    return false;
  }
}
