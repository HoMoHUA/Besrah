package ir.arklyn.besrah;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** The WebView owns ciphertext only at rest. The key never crosses the bridge. */
final class SessionCipher {
    private static final String ALIAS = "ir.arklyn.besrah.provider.v1";

    private static synchronized SecretKey key(boolean create) throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        SecretKey existing = (SecretKey) store.getKey(ALIAS, null);
        if (existing != null || !create) return existing;
        KeyGenerator gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        gen.init(new KeyGenParameterSpec.Builder(ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256).build());
        return gen.generateKey();
    }

    static String transform(String provider, String input, boolean seal) {
        if (!("snapp".equals(provider) || "tapsi".equals(provider) || "snappPay".equals(provider))
            || input == null || input.length() > 32768) return null;
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            byte[] aad = (ALIAS + ":" + provider).getBytes(StandardCharsets.UTF_8);
            if (seal) {
                cipher.init(Cipher.ENCRYPT_MODE, key(true));
                cipher.updateAAD(aad);
                byte[] encrypted = cipher.doFinal(input.getBytes(StandardCharsets.UTF_8));
                return Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP) + "."
                    + Base64.encodeToString(encrypted, Base64.NO_WRAP);
            }
            int split = input.indexOf('.');
            if (split != 16) return null;
            byte[] iv = Base64.decode(input.substring(0, split), Base64.NO_WRAP);
            if (iv.length != 12) return null;
            cipher.init(Cipher.DECRYPT_MODE, key(false), new GCMParameterSpec(128, iv));
            cipher.updateAAD(aad);
            return new String(cipher.doFinal(Base64.decode(input.substring(split + 1), Base64.NO_WRAP)), StandardCharsets.UTF_8);
        } catch (Exception unavailable) {
            return null;
        }
    }
}
