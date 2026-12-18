package ar.com.fipephp.core.domain

import java.math.BigDecimal
import java.math.RoundingMode

object ExactMoney {
    fun parse(text: String): BigDecimal {
        require(text.matches(Regex("-?(0|[1-9][0-9]*)\\.[0-9]{2}")))
        return BigDecimal(text).setScale(2, RoundingMode.UNNECESSARY)
    }
    fun add(first: String, second: String) = parse(first).add(parse(second)).toPlainString()
    fun subtract(first: String, second: String) = parse(first).subtract(parse(second)).toPlainString()
}
