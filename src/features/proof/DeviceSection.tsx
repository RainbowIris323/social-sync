import {
  type ExportCapabilities,
  type ExportPlan,
  UNSUPPORTED_MESSAGES,
} from '../../engine/capabilities';

/** What {@link DeviceSection} shows. */
export interface DeviceSectionProps {
  /** The detected capabilities: `undefined` while checking, `null` without WebCodecs. */
  caps: ExportCapabilities | null | undefined;
  /** The plan made from `caps`, or `null` while checking. */
  plan: ExportPlan | null;
  /** The H.264 codec string an export will use, `null` for none, `undefined` while checking. */
  h264Codec: string | null | undefined;
}

/**
 * Formats whether a WebCodecs API exists.
 *
 * @param present - Whether it exists.
 * @returns `present` or `absent`.
 */
function presence(present: boolean | undefined): string {
  return present ? 'present' : 'absent';
}

/**
 * The "This device" part of the proof screen: what the web view can encode and decode, the codec
 * string an export will use and the user agent, so a phone with no console still reports enough to
 * diagnose a failure.
 *
 * @param props - The capabilities, plan and codec string.
 * @returns The section.
 */
export function DeviceSection({ caps, plan, h264Codec }: DeviceSectionProps) {
  return (
    <section aria-label="Device capabilities">
      <h2>This device</h2>
      {caps === undefined ? (
        <p>Checking encoders…</p>
      ) : (
        <>
          <p>
            H.264 encode: {caps?.h264Encode ? 'yes' : 'no'} · AAC encode:{' '}
            {caps?.aacEncode ? 'yes' : 'no'}
          </p>
          <p>
            AudioEncoder: {presence(caps?.audioEncoderPresent)} · AudioDecoder:{' '}
            {presence(caps?.audioDecoderPresent)}
          </p>
        </>
      )}
      {h264Codec !== undefined && <p>H.264 codec: {h264Codec ?? 'none'}</p>}
      <p className="proof__agent">User agent: {navigator.userAgent}</p>
      {plan && !plan.ok && (
        <p className="proof__problem" role="alert">
          {UNSUPPORTED_MESSAGES[plan.reason]}
        </p>
      )}
    </section>
  );
}
