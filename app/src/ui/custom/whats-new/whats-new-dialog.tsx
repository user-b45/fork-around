import * as React from 'react'
import { encodePathAsUrl } from '../../../lib/path'
import { DefaultDialogFooter, Dialog, DialogContent } from '../../dialog'
import { Button } from '../../lib/button'
import { Octicon, image } from '../../octicons'
import { IShowcaseFeature, showcaseFeatures } from './features'

interface IWhatsNewDialogProps {
  readonly onDismissed: () => void
}

function FeatureScreenshot({ feature }: { feature: IShowcaseFeature }) {
  const [failed, setFailed] = React.useState(false)
  const onError = React.useCallback(() => setFailed(true), [])

  if (feature.screenshot === undefined || failed) {
    return (
      <span className="screenshot-placeholder secondary-text">
        <Octicon symbol={image} />
        Screenshot pending
      </span>
    )
  }

  return (
    <img
      src={encodePathAsUrl(
        __dirname,
        'static',
        'forkaround',
        'whats-new',
        feature.screenshot
      )}
      alt={`${feature.title} in ForkAround`}
      onError={onError}
    />
  )
}

function FeatureRow({
  feature,
  onPreview,
}: {
  readonly feature: IShowcaseFeature
  readonly onPreview: (feature: IShowcaseFeature) => void
}) {
  const showPreview = React.useCallback(
    () => onPreview(feature),
    [feature, onPreview]
  )

  return (
    <section className="showcase-feature">
      <Button
        id={`showcase-${feature.id}`}
        className="showcase-screenshot"
        ariaLabel={`Preview ${feature.title}`}
        onClick={showPreview}
      >
        <FeatureScreenshot feature={feature} />
      </Button>
      <div>
        {[feature, ...(feature.related ?? [])].map(item => (
          <React.Fragment key={item.id}>
            <h2>{item.title}</h2>
            <p>{item.description}</p>
          </React.Fragment>
        ))}
      </div>
    </section>
  )
}

export function WhatsNewDialog({ onDismissed }: IWhatsNewDialogProps) {
  const [preview, setPreview] = React.useState<IShowcaseFeature | null>(null)
  const content = React.useRef<HTMLDivElement | null>(null)
  const listScrollTop = React.useRef(0)
  const previousFeature = React.useRef<string | null>(null)
  const backButton = React.useRef<HTMLButtonElement | null>(null)

  React.useLayoutEffect(() => {
    if (content.current === null) {
      return
    }

    if (preview !== null) {
      content.current.scrollTop = 0
      backButton.current?.focus()
    } else if (previousFeature.current !== null) {
      content.current
        .querySelector<HTMLButtonElement>(
          `#showcase-${previousFeature.current}`
        )
        ?.focus()
      content.current.scrollTop = listScrollTop.current
    }
  }, [preview])

  const showPreview = React.useCallback((feature: IShowcaseFeature) => {
    listScrollTop.current = content.current?.scrollTop ?? 0
    previousFeature.current = feature.id
    setPreview(feature)
  }, [])

  const showList = React.useCallback(() => setPreview(null), [])
  const onContentRef = React.useCallback((element: HTMLDivElement | null) => {
    content.current = element
  }, [])
  const onBackButtonRef = React.useCallback(
    (button: HTMLButtonElement | null) => {
      backButton.current = button
    },
    []
  )

  return (
    <Dialog
      id="forkaround-whats-new"
      title="What's New"
      onDismissed={onDismissed}
      onSubmit={onDismissed}
      focusCloseButtonOnOpen={true}
    >
      <DialogContent onRef={onContentRef}>
        {preview === null ? (
          showcaseFeatures.map(feature => (
            <FeatureRow
              key={feature.id}
              feature={feature}
              onPreview={showPreview}
            />
          ))
        ) : (
          <div className="showcase-preview">
            <Button onButtonRef={onBackButtonRef} onClick={showList}>
              Back to features
            </Button>
            <h2>{preview.title}</h2>
            <div className="showcase-screenshot">
              <FeatureScreenshot key={preview.id} feature={preview} />
            </div>
          </div>
        )}
      </DialogContent>
      <DefaultDialogFooter />
    </Dialog>
  )
}
