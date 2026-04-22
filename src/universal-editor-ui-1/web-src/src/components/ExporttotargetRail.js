/*
 * <license header>
 */

import React, { useState, useEffect, useCallback, useRef } from 'react'
import { attach } from '@adobe/uix-guest'
import {
  Flex,
  ProgressCircle,
  Provider,
  Content,
  defaultTheme,
  Text,
  TextField,
  Button,
  Heading,
  Divider
} from '@adobe/react-spectrum'

import { extensionId } from './Constants'
import { getFullPageHtmlFromUniversalEditor } from '../utils/uePageHtml'

const IMS_TOKEN_URL = 'https://ims-na1.adobelogin.com/ims/token/v3'
const IMS_SCOPE =
  'openid,AdobeID,target_sdk,additional_info.projectedProductContext,read_organizations,additional_info.roles'
const STORAGE_KEY = 'export2target.config.v1'

function loadSavedConfig () {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    return JSON.parse(raw)
  } catch {
    return {}
  }
}

function saveNonSecretConfig (payload) {
  const prev = loadSavedConfig()
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      ...prev,
      clientId: payload.clientId,
      imsOrgId: payload.imsOrgId,
      workspace: payload.workspace,
      mcTenant: payload.mcTenant,
      offerName: payload.offerName,
      content: payload.content
    })
  )
}

export default function ExporttotargetRail () {
  const saved = typeof localStorage !== 'undefined' ? loadSavedConfig() : {}

  const guestConnectionRef = useRef(null)
  const [clientId, setClientId] = useState(saved.clientId || '')
  const [clientSecret, setClientSecret] = useState('')
  const [imsOrgId, setImsOrgId] = useState(saved.imsOrgId || '')
  const [workspace, setWorkspace] = useState(saved.workspace || '')
  const [mcTenant, setMcTenant] = useState(saved.mcTenant || '')
  const [offerName, setOfferName] = useState(saved.offerName || 'HELLO-WORLD-EDS')
  const [content, setContent] = useState(
    saved.content || '<div class="target-offer">Stage workspace HTML offer</div>'
  )
  const [loading, setLoading] = useState(false)
  const [htmlDumpLoading, setHtmlDumpLoading] = useState(false)
  const [status, setStatus] = useState(null)

  useEffect(() => {
    (async () => {
      guestConnectionRef.current = await attach({ id: extensionId })
    })()
  }, [])

  const loadHtmlFromUniversalEditor = useCallback(async () => {
    setStatus(null)
    const guest = guestConnectionRef.current
    if (!guest) {
      setStatus({
        type: 'error',
        message: 'Not connected to Universal Editor yet. Wait a moment and try again.'
      })
      return
    }
    setHtmlDumpLoading(true)
    try {
      const html = await getFullPageHtmlFromUniversalEditor(guest)
      setContent(html)
      setStatus({
        type: 'success',
        message: `Loaded full HTML (${html.length} characters) from the editor context.`
      })
    } catch (e) {
      setStatus({
        type: 'error',
        message: e.message || String(e)
      })
    } finally {
      setHtmlDumpLoading(false)
    }
  }, [])

  const exportToTarget = useCallback(async () => {
    setStatus(null)
    const id = clientId.trim()
    const secret = clientSecret.trim()
    const org = imsOrgId.trim()
    const ws = workspace.trim()
    const tenant = mcTenant.trim()

    if (!id || !secret || !org || !ws || !tenant) {
      setStatus({
        type: 'error',
        message:
          'client_id, client_secret, x-gw-ims-org-id, workspace, and MC tenant (e.g. ags489 in the mc.adobe.io URL) are required.'
      })
      return
    }

    setLoading(true)
    try {
      const tokenBody = new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: id,
        client_secret: secret,
        scope: IMS_SCOPE
      })
      const tokenRes = await fetch(IMS_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: tokenBody
      })
      const tokenJson = await tokenRes.json().catch(() => ({}))
      if (!tokenRes.ok) {
        const msg =
          tokenJson.error_description ||
          tokenJson.error ||
          tokenRes.statusText ||
          'IMS token request failed'
        throw new Error(msg)
      }
      const accessToken = tokenJson.access_token
      if (!accessToken) {
        throw new Error('IMS response did not include access_token')
      }

      const targetUrl = `https://mc.adobe.io/${encodeURIComponent(tenant)}/target/offers/content`
      const offerRes = await fetch(targetUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'x-api-key': id,
          'x-gw-ims-org-id': org,
          'Content-Type': 'application/vnd.adobe.target.v2+json'
        },
        body: JSON.stringify({
          name: (offerName || 'HELLO-WORLD-EDS').trim(),
          workspace: ws,
          content: content || ''
        })
      })
      const offerText = await offerRes.text()
      let offerJson
      try {
        offerJson = JSON.parse(offerText)
      } catch {
        offerJson = null
      }
      if (!offerRes.ok) {
        const msg =
          (offerJson && (offerJson.message || offerJson.error)) ||
          offerText ||
          offerRes.statusText
        throw new Error(typeof msg === 'string' ? msg : JSON.stringify(msg))
      }

      saveNonSecretConfig({
        clientId: id,
        imsOrgId: org,
        workspace: ws,
        mcTenant: tenant,
        offerName: (offerName || '').trim(),
        content
      })

      setStatus({
        type: 'success',
        message: offerJson
          ? `Success: ${JSON.stringify(offerJson)}`
          : 'Offer created successfully.'
      })
    } catch (e) {
      setStatus({
        type: 'error',
        message: e.message || String(e)
      })
    } finally {
      setLoading(false)
    }
  }, [
    clientId,
    clientSecret,
    imsOrgId,
    workspace,
    mcTenant,
    offerName,
    content
  ])

  return (
    <Provider theme={defaultTheme} colorScheme='light'>
      <Content margin='size-200'>
        <Flex direction='column' gap='size-200' width='100%'>
          <Heading level={3}>Export to Adobe Target</Heading>
          <Text>
            Credentials are used only in this session for IMS and Target calls. Only non-secret
            fields are saved in the browser. Prefer a server-side proxy for production so the client
            secret never runs in the browser.
          </Text>
          <Divider size='S' />

          <TextField
            label='client_id'
            description='Adobe I/O project credential (Technical Account). Also sent as x-api-key.'
            width='100%'
            value={clientId}
            onChange={setClientId}
          />
          <TextField
            label='client_secret'
            description='Not stored locally. Enter each session or use a secure backend.'
            width='100%'
            type='password'
            value={clientSecret}
            onChange={setClientSecret}
          />
          <TextField
            label='x-gw-ims-org-id'
            description='IMS organization ID (e.g. 523BF0605768FF0E7F000101@AdobeOrg)'
            width='100%'
            value={imsOrgId}
            onChange={setImsOrgId}
          />
          <TextField
            label='workspace'
            description='Target workspace ID (e.g. 8070438)'
            width='100%'
            value={workspace}
            onChange={setWorkspace}
          />
          <TextField
            label='MC tenant (URL segment)'
            description='Path segment in your Target API base URL after mc.adobe.io/ (e.g. ags489)'
            width='100%'
            value={mcTenant}
            onChange={setMcTenant}
          />
          <TextField
            label='Offer name'
            width='100%'
            value={offerName}
            onChange={setOfferName}
          />
          <TextField
            label='HTML content'
            description='Offer body sent as content. Use the button below to pull the full page HTML from Universal Editor when available.'
            width='100%'
            value={content}
            onChange={setContent}
            isMultiline
          />

          <Flex direction='row' gap='size-100' alignItems='center'>
            <Button variant='secondary' onPress={loadHtmlFromUniversalEditor} isDisabled={htmlDumpLoading || loading}>
              Load full HTML from Universal Editor
            </Button>
            {htmlDumpLoading && (
              <ProgressCircle size='S' aria-label='Loading HTML from editor' isIndeterminate />
            )}
          </Flex>

          <Flex direction='row' gap='size-100' alignItems='center'>
            <Button variant='accent' onPress={exportToTarget} isDisabled={loading || htmlDumpLoading}>
              Export to Target
            </Button>
            {loading && <ProgressCircle size='S' aria-label='Exporting' isIndeterminate />}
          </Flex>

          {status && (
            <Text UNSAFE_style={{ color: status.type === 'error' ? '#c9252d' : '#007a4d' }}>
              {status.message}
            </Text>
          )}
        </Flex>
      </Content>
    </Provider>
  )
}
