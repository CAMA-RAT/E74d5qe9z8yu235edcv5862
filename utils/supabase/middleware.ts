import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

// Lista de emails sin acceso a módulos restringidos (complementa las políticas RLS de BD)
const BLOCKED_EMAILS = ['asisttup@gmail.com'];
// Rutas protegidas que los usuarios bloqueados no pueden ver
const RESTRICTED_PATHS = ['/cotizaciones'];

function createRedirectWithCookies(
  url: Parameters<typeof NextResponse.redirect>[0],
  source: NextResponse
) {
  const redirectResponse = NextResponse.redirect(url)
  source.cookies.getAll().forEach((cookie) => {
    redirectResponse.cookies.set(cookie)
  })
  return redirectResponse
}

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  })

  const pathname = request.nextUrl.pathname
  const isAuthRoute = pathname.startsWith('/login') || pathname.startsWith('/auth')
  const isDeniedRoute = pathname.startsWith('/acceso-denegado')
  const hadAuthCookies = request.cookies
    .getAll()
    .some(
      (c) =>
        c.name.startsWith('sb-') &&
        c.name.includes('-auth-token') &&
        !c.name.endsWith('-code-verifier') &&
        c.value.length > 0
    )

  try {
    const supabase = createServerClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        cookies: {
          getAll() {
            return request.cookies.getAll()
          },
          setAll(cookiesToSet) {
            cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
            supabaseResponse = NextResponse.next({
              request,
            })
            cookiesToSet.forEach(({ name, value, options }) =>
              supabaseResponse.cookies.set(name, value, options)
            )
          },
        },
      }
    )

    // Refrescar el token de sesión (muy importante)
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()

    if (!user && !isAuthRoute && !isDeniedRoute) {
      const url = request.nextUrl.clone()
      url.pathname = '/login'
      const isSessionMissingOnly = authError?.name === 'AuthSessionMissingError'
      if (hadAuthCookies || (authError && !isSessionMissingOnly)) {
        url.searchParams.set(
          'error',
          'Tu sesión expiró. Inicia sesión de nuevo (tus borradores locales están a salvo).'
        )
      }
      return createRedirectWithCookies(url, supabaseResponse)
    }

    if (user && isAuthRoute) {
      const url = request.nextUrl.clone()
      url.pathname = '/'
      url.searchParams.delete('error')
      return createRedirectWithCookies(url, supabaseResponse)
    }

    // Bloquear acceso por email a rutas restringidas
    if (user && user.email && BLOCKED_EMAILS.includes(user.email.toLowerCase())) {
      const isRestrictedPath = RESTRICTED_PATHS.some((path) => pathname.startsWith(path))
      if (isRestrictedPath) {
        const url = request.nextUrl.clone()
        url.pathname = '/acceso-denegado'
        return createRedirectWithCookies(url, supabaseResponse)
      }
    }
  } catch (e) {
    console.error('Middleware auth error:', e)
    // Si no existen cookies de sesión de Supabase en absoluto, no fallar abierto: redirigir a /login
    if (!hadAuthCookies && !isAuthRoute && !isDeniedRoute) {
      const url = request.nextUrl.clone()
      url.pathname = '/login'
      url.searchParams.set('error', 'No se pudo validar tu sesión. Por favor inicia sesión de nuevo.')
      return NextResponse.redirect(url)
    }
  }

  return supabaseResponse
}
