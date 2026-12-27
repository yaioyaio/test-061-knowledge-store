/**
 * API 프록시 라우트 핸들러 — /api/v1/* 전부를 백엔드로 전달.
 * 이유: next.config 리라이트는 목적지에 IPv6 대괄호([::1])를 못 씀 (path-to-regexp 오류).
 *       라우트 핸들러는 런타임 환경변수를 읽고 IPv6 목적지도 지원한다.
 * 환경변수: API_BACKEND (기본 http://127.0.0.1:8080)
 */

import { NextRequest } from 'next/server';

const BACKEND = process.env.API_BACKEND ?? 'http://127.0.0.1:8080';

/** 메서드별 전달 — 쿠키·본문·상태 코드를 그대로 중계한다. */
async function proxy(req: NextRequest, method: string): Promise<Response> {
  const url = new URL(req.url);
  const target = `${BACKEND}/api/v1${url.pathname.replace(/^\/api\/v1/, '')}${url.search}`;

  const headers = new Headers();
  // 호스트성 헤더 제외 — 대상 서버 기준 재작성
  for (const [key, value] of req.headers) {
    const lower = key.toLowerCase();
    if (lower === 'host' || lower === 'connection') continue;
    headers.set(key, value);
  }

  const init: RequestInit = {
    method,
    headers,
  };

  if (method !== 'GET' && method !== 'HEAD') {
    init.body = await req.arrayBuffer();
  }

  const res = await fetch(target, init);

  // 응답 헤더 중 hop-by-hop 제외 복사
  const resHeaders = new Headers();
  for (const [key, value] of res.headers) {
    const lower = key.toLowerCase();
    if (
      lower === 'connection' ||
      lower === 'transfer-encoding' ||
      lower === 'keep-alive'
    ) {
      continue;
    }
    resHeaders.set(key, value);
  }

  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers: resHeaders,
  });
}

export async function GET(req: NextRequest) {
  return proxy(req, 'GET');
}

export async function POST(req: NextRequest) {
  return proxy(req, 'POST');
}

export async function PUT(req: NextRequest) {
  return proxy(req, 'PUT');
}

export async function PATCH(req: NextRequest) {
  return proxy(req, 'PATCH');
}

export async function DELETE(req: NextRequest) {
  return proxy(req, 'DELETE');
}