// "Add this plan" asks from anywhere (Settings card, ?plan= link); PlanImportHost answers them.
import { ref } from 'vue';

export const planRequest = ref<string | null>(null);

export function askForPlan(input: string): void {
  planRequest.value = input;
}

// survives the Google sign-in redirect, which reloads the page
const WAITING_KEY = 'notevra.planAfterSignIn';

export function rememberForSignIn(slug: string): void {
  try { sessionStorage.setItem(WAITING_KEY, slug); } catch { /* private mode: the ask is lost on reload */ }
}

export function takeRemembered(): string | null {
  try {
    const slug = sessionStorage.getItem(WAITING_KEY);
    sessionStorage.removeItem(WAITING_KEY);
    return slug;
  } catch {
    return null;
  }
}

// ?plan=<slug> from a /s/ page or from Brief to Plan; removed from the address bar once read
export function takePlanFromUrl(): string | null {
  const query = new URLSearchParams(location.search);
  const slug = query.get('plan');
  if (!slug) return null;
  query.delete('plan');
  const rest = query.toString();
  history.replaceState(history.state, '', `${location.pathname}${rest ? `?${rest}` : ''}${location.hash}`);
  return slug;
}
