import type {
  AppStatusResponse,
  ChatApiRequest,
  ChatApiResponse,
  CompressLevel,
  CvInputPayload,
  CvReviewNotes,
  CvStructuredData,
  PdfProtectAction,
  QuotaAuthorizeRequest,
  QuotaAuthorizeResponse,
  QuotaSnapshot,
  WorkerResultResponse
} from '../types/tools';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfter?: string;
  readonly turnstileRequired?: boolean;

  constructor(
    status: number,
    code: string,
    message: string,
    opts?: { retryAfter?: string; turnstileRequired?: boolean }
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.retryAfter = opts?.retryAfter;
    this.turnstileRequired = opts?.turnstileRequired;
  }
}

interface RawErrorBody {
  code?: string;
  error?: string;
  message?: string;
  retry_after?: string;
  turnstile_required?: boolean;
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  const contentType = res.headers.get('content-type') || '';
  const isJson = contentType.includes('application/json');

  if (!res.ok) {
    let body: RawErrorBody = {};
    if (isJson) {
      try {
        body = (await res.json()) as RawErrorBody;
      } catch {
        body = {};
      }
    } else {
      try {
        const text = await res.text();
        if (text) body = { message: text };
      } catch {
        body = {};
      }
    }

    const code = body.code || body.error || `HTTP_${res.status}`;
    const message =
      body.message ||
      (res.status === 503
        ? 'Layanan lagi padat sebentar, coba lagi dalam beberapa detik ya.'
        : 'Terjadi kendala saat menghubungi server.');
    throw new ApiError(res.status, code, message, {
      retryAfter: body.retry_after,
      turnstileRequired: body.turnstile_required
    });
  }

  return (await res.json()) as T;
}

export async function fetchStatus(): Promise<AppStatusResponse> {
  const res = await fetch('/api/status', {
    method: 'GET',
    credentials: 'include',
    headers: { Accept: 'application/json' }
  });
  return parseJsonOrThrow<AppStatusResponse>(res);
}

export async function authorizeQuota(
  req: QuotaAuthorizeRequest
): Promise<QuotaAuthorizeResponse> {
  const res = await fetch('/api/quota/authorize', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify(req)
  });
  return parseJsonOrThrow<QuotaAuthorizeResponse>(res);
}

export async function sendChat(req: ChatApiRequest): Promise<ChatApiResponse> {
  const res = await fetch('/api/chat', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify(req)
  });
  return parseJsonOrThrow<ChatApiResponse>(res);
}

export async function requestCvPolish(
  input: CvInputPayload,
  turnstileToken?: string
): Promise<{
  cvData: CvStructuredData;
  reviewNotes?: CvReviewNotes;
  reply: string;
  quota: QuotaSnapshot;
}> {
  const shortInstruction = input.roleTitle.trim()
    ? `Susun dan rapikan CV kerja lengkap untuk posisi ${input.roleTitle.trim()}`
    : 'Susun dan rapikan CV kerja lengkap sesuai data terlampir';

  const response = await sendChat({
    mode: 'cv',
    message: shortInstruction,
    locked_tool: 'cv',
    cv_input: input,
    turnstile_token: turnstileToken
  });

  if (!response.cv_data) {
    throw new ApiError(
      502,
      'INVALID_CV_RESPONSE',
      'Data CV belum lengkap dari server. Coba periksa isian dan ulangi ya.'
    );
  }

  return {
    cvData: response.cv_data,
    reviewNotes: response.review_notes,
    reply: response.reply,
    quota: response.quota
  };
}

export async function convertOfficeToPdf(
  file: File,
  turnstileToken?: string
): Promise<WorkerResultResponse> {
  const form = new FormData();
  form.append('file', file);
  if (turnstileToken) form.append('turnstile_token', turnstileToken);

  const res = await fetch('/api/worker/office-to-pdf', {
    method: 'POST',
    credentials: 'include',
    body: form
  });
  return parseJsonOrThrow<WorkerResultResponse>(res);
}

export async function compressPdf(
  file: File,
  level: CompressLevel,
  turnstileToken?: string
): Promise<WorkerResultResponse> {
  const form = new FormData();
  form.append('file', file);
  form.append('level', level);
  if (turnstileToken) form.append('turnstile_token', turnstileToken);

  const res = await fetch('/api/worker/compress-pdf', {
    method: 'POST',
    credentials: 'include',
    body: form
  });
  return parseJsonOrThrow<WorkerResultResponse>(res);
}

export async function protectPdf(
  file: File,
  action: PdfProtectAction,
  password: string,
  turnstileToken?: string
): Promise<WorkerResultResponse> {
  const form = new FormData();
  form.append('file', file);
  form.append('action', action);
  form.append('password', password);
  if (turnstileToken) form.append('turnstile_token', turnstileToken);

  const res = await fetch('/api/worker/pdf-protect', {
    method: 'POST',
    credentials: 'include',
    body: form
  });
  return parseJsonOrThrow<WorkerResultResponse>(res);
}

export async function downloadRemoteBlob(downloadUrl: string): Promise<Blob> {
  const res = await fetch(downloadUrl, {
    method: 'GET',
    credentials: 'include'
  });
  if (!res.ok) {
    await parseJsonOrThrow<never>(res);
  }
  return res.blob();
}

export async function deleteRemoteFile(deleteUrlOrJobId: string): Promise<void> {
  const url = deleteUrlOrJobId.startsWith('/api/')
    ? deleteUrlOrJobId
    : `/api/files/${encodeURIComponent(deleteUrlOrJobId)}`;
  const res = await fetch(url, {
    method: 'DELETE',
    credentials: 'include'
  });
  if (!res.ok && res.status !== 404 && res.status !== 410) {
    await parseJsonOrThrow<never>(res);
  }
}
