import { lazy } from 'react'
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom'
import Layout from './components/Layout'
import Home from './pages/Home'

const SplitTunnel = lazy(() => import('./pages/SplitTunnel'))
const Multi = lazy(() => import('./pages/Multi'))
const CdnNodes = lazy(() => import('./pages/CdnNodes'))
const DnsExit = lazy(() => import('./pages/DnsExit'))
const Stun = lazy(() => import('./pages/Stun'))
const Query = lazy(() => import('./pages/Query'))

function NotFound() {
  return (
    <div className="py-20 text-center">
      <div className="text-6xl font-bold text-gray-300 dark:text-gray-700">404</div>
      <p className="mt-4 text-gray-500">页面不存在或已被移动。</p>
      <Link to="/" className="mt-6 inline-block rounded-lg border border-gray-200 px-4 py-2 text-sm hover:bg-gray-50 dark:border-gray-700 dark:hover:bg-gray-800">
        返回本机 IP 查询
      </Link>
    </div>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
          <Route element={<Layout />}>
            <Route index element={<Home />} />
            <Route path="split-tunnel" element={<SplitTunnel />} />
            <Route path="multi" element={<Multi />} />
            <Route path="cdn-node-lookup" element={<CdnNodes />} />
            <Route path="dns-exit-lookup" element={<DnsExit />} />
            <Route path="stun" element={<Stun />} />
            <Route path="query" element={<Query />} />
            <Route path="*" element={<NotFound />} />
          </Route>
      </Routes>
    </BrowserRouter>
  )
}
