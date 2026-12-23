package com.awanku.drive;

import androidx.annotation.OptIn;
import androidx.media3.common.Format;
import androidx.media3.common.util.Consumer;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.extractor.text.CuesWithTiming;
import androidx.media3.extractor.text.DefaultSubtitleParserFactory;
import androidx.media3.extractor.text.SubtitleParser;

/**
 * Pembaca subtitel yang tidak menghentikan video. ExoPlayer membaca subtitel bawaan MKV bersamaan dengan
 * videonya; satu baris subtitel yang rusak dulu membuat seluruh video berhenti di titik itu. Di sini
 * baris yang tidak terbaca dilewati saja.
 */
@OptIn(markerClass = UnstableApi.class)
final class SafeSubtitles implements SubtitleParser.Factory {

    private final SubtitleParser.Factory base = new DefaultSubtitleParserFactory();

    @Override
    public boolean supportsFormat(Format format) {
        return base.supportsFormat(format);
    }

    @Override
    public int getCueReplacementBehavior(Format format) {
        return base.getCueReplacementBehavior(format);
    }

    @Override
    public SubtitleParser create(Format format) {
        final SubtitleParser p = base.create(format);
        return new SubtitleParser() {
            @Override
            public void parse(byte[] data, int offset, int length, OutputOptions options, Consumer<CuesWithTiming> output) {
                try {
                    p.parse(data, offset, length, options, output);
                } catch (RuntimeException e) {
                    android.util.Log.w("AwankuDrive", "Baris subtitel rusak dilewati", e);
                    p.reset();
                }
            }

            @Override
            public void reset() {
                p.reset();
            }

            @Override
            public int getCueReplacementBehavior() {
                return p.getCueReplacementBehavior();
            }
        };
    }
}
