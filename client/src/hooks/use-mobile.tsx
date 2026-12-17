import * as React from "react"

const MOBILE_BREAKPOINT = 768

export function useIsMobile() {
  const [isMobile, setIsMobile] = React.useState<boolean | undefined>(undefined)

  React.useEffect(() => {
    let mql: MediaQueryList | null = null
    let cleanup: (() => void) | null = null

    // Wait for stylesheets to load before measuring layout
    const setupMediaQuery = () => {
      mql = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`)
      const onChange = () => {
        setIsMobile(window.innerWidth < MOBILE_BREAKPOINT)
      }
      mql.addEventListener("change", onChange)
      setIsMobile(window.innerWidth < MOBILE_BREAKPOINT)
      cleanup = () => {
        if (mql) {
          mql.removeEventListener("change", onChange)
        }
      }
    }

    if (document.readyState === 'complete') {
      // Use requestAnimationFrame to defer until after initial render
      requestAnimationFrame(setupMediaQuery)
    } else {
      const handleLoad = () => {
        requestAnimationFrame(setupMediaQuery)
      }
      window.addEventListener('load', handleLoad, { once: true })
      cleanup = () => {
        window.removeEventListener('load', handleLoad)
        if (mql) {
          mql.removeEventListener("change", () => {})
        }
      }
    }

    return () => {
      if (cleanup) cleanup()
    }
  }, [])

  return !!isMobile
}
