package ar.com.fipephp.core.dto

import java.math.BigDecimal
import java.time.Instant
import java.time.LocalDate
import java.time.YearMonth
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.descriptors.PrimitiveSerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonPrimitive

typealias IdText = @Serializable(with = IdSerializer::class) String
typealias MoneyText = @Serializable(with = MoneySerializer::class) String
typealias PositiveMoneyText = @Serializable(with = PositiveMoneySerializer::class) String
typealias DateText = @Serializable(with = DateSerializer::class) String
typealias MonthText = @Serializable(with = MonthSerializer::class) String
typealias TimestampText = @Serializable(with = TimestampSerializer::class) String

abstract class CheckedText(private val label: String) : KSerializer<String> {
    override val descriptor = PrimitiveSerialDescriptor(label, PrimitiveKind.STRING)
    protected abstract fun valid(value: String): Boolean
    override fun deserialize(decoder: Decoder): String {
        val value = if (decoder is JsonDecoder) {
            val primitive = decoder.decodeJsonElement() as? JsonPrimitive
            if (primitive == null || !primitive.isString) throw SerializationException("$label requiere texto JSON")
            primitive.content
        } else decoder.decodeString()
        if (!valid(value)) throw SerializationException("$label fuera del contrato")
        return value
    }
    override fun serialize(encoder: Encoder, value: String) {
        if (!valid(value)) throw SerializationException("$label fuera del contrato")
        encoder.encodeString(value)
    }
}
object IdSerializer : CheckedText("Id") {
    override fun valid(value: String) = value.matches(Regex("[1-9][0-9]{0,18}")) && (value.length < 19 || value <= "9223372036854775807")
}
object MoneySerializer : CheckedText("Money") {
    override fun valid(value: String) = value.matches(Regex("-?(0|[1-9][0-9]*)\\.[0-9]{2}"))
}
object PositiveMoneySerializer : CheckedText("MoneyInput") {
    override fun valid(value: String) = value.matches(Regex("(0|[1-9][0-9]{0,16})\\.[0-9]{2}")) && value.toBigDecimal() > BigDecimal.ZERO
}
object DateSerializer : CheckedText("Date") {
    override fun valid(value: String) = value.matches(Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}")) && runCatching { LocalDate.parse(value).year in 1900..9999 }.getOrDefault(false)
}
object MonthSerializer : CheckedText("Month") {
    override fun valid(value: String) = value.matches(Regex("[0-9]{4}-[0-9]{2}")) && runCatching { YearMonth.parse(value).year in 1900..9999 }.getOrDefault(false)
}
object TimestampSerializer : CheckedText("Timestamp") {
    override fun valid(value: String) = runCatching { Instant.parse(value); value.endsWith("Z") }.getOrDefault(false)
}
