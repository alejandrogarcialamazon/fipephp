package ar.com.fipephp.core.session

import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

interface SessionKeyProvider { fun key(): SecretKey; fun invalidate() }

/** AES-GCM estándar: IV nuevo del proveedor y AAD ligada a la API configurada. */
class SessionCipher(private val keys: SessionKeyProvider, private val endpoint: String) {
    fun encrypt(plaintext: String): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, keys.key())
        require(cipher.iv.size == 12)
        cipher.updateAAD(endpoint.toByteArray(Charsets.UTF_8))
        return Base64.getEncoder().encodeToString(byteArrayOf(1) + cipher.iv + cipher.doFinal(plaintext.toByteArray(Charsets.UTF_8)))
    }
    fun decrypt(payload: String): String {
        require(payload.length <= 8192)
        val bytes = Base64.getDecoder().decode(payload)
        require(bytes.size >= 29 && bytes[0] == 1.toByte())
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, keys.key(), GCMParameterSpec(128, bytes.copyOfRange(1, 13)))
        cipher.updateAAD(endpoint.toByteArray(Charsets.UTF_8))
        return cipher.doFinal(bytes.copyOfRange(13, bytes.size)).toString(Charsets.UTF_8)
    }
    fun invalidate() = keys.invalidate()
}
