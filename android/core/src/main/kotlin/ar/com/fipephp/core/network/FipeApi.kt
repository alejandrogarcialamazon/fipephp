package ar.com.fipephp.core.network

import ar.com.fipephp.core.dto.*
import ar.com.fipephp.core.session.BoundSession
import retrofit2.Response
import retrofit2.http.*

interface FipeApi {
    @GET("health/live") suspend fun live(): Response<Envelope<HealthDto>>
    @GET("health/ready") suspend fun ready(): Response<Envelope<HealthDto>>
    @POST("auth/register") suspend fun register(@Body body: RegisterRequest): Response<Envelope<UserDto>>
    @POST("auth/login") suspend fun login(@Body body: LoginRequest): Response<Envelope<SessionDto>>
    @POST("auth/logout") suspend fun logout(@Tag binding: BoundSession? = null): Response<Envelope<LogoutDto>>
    @GET("me") suspend fun me(@Tag binding: BoundSession? = null): Response<Envelope<UserDto>>
    @GET("currencies") suspend fun currencies(): Response<Envelope<List<CurrencyDto>>>
    @GET("accounts") suspend fun accounts(@QueryMap filters: Map<String, String> = emptyMap(), @Tag binding: BoundSession? = null): Response<Envelope<List<AccountDto>>>
    @POST("accounts") suspend fun createAccount(@Body body: AccountRequest): Response<Envelope<AccountDto>>
    @GET("accounts/{id}") suspend fun account(@Path("id") id: String): Response<Envelope<AccountDto>>
    @PATCH("accounts/{id}") suspend fun patchAccount(@Path("id") id: String, @Header("X-Expected-Version") version: String, @Body body: CatalogPatch): Response<Envelope<AccountDto>>
    @DELETE("accounts/{id}") suspend fun archiveAccount(@Path("id") id: String, @Header("X-Expected-Version") version: String): Response<Envelope<IdResultDto>>
    @GET("categories") suspend fun categories(@QueryMap filters: Map<String, String> = emptyMap(), @Tag binding: BoundSession? = null): Response<Envelope<List<CategoryDto>>>
    @POST("categories") suspend fun createCategory(@Body body: CategoryRequest): Response<Envelope<CategoryDto>>
    @GET("categories/{id}") suspend fun category(@Path("id") id: String): Response<Envelope<CategoryDto>>
    @PATCH("categories/{id}") suspend fun patchCategory(@Path("id") id: String, @Header("X-Expected-Version") version: String, @Body body: CatalogPatch): Response<Envelope<CategoryDto>>
    @DELETE("categories/{id}") suspend fun archiveCategory(@Path("id") id: String, @Header("X-Expected-Version") version: String): Response<Envelope<IdResultDto>>
    @GET("transactions") suspend fun movements(@QueryMap filters: Map<String, String> = emptyMap(), @Tag binding: BoundSession? = null): Response<Envelope<List<MovementDto>>>
    @POST("transactions") suspend fun createMovement(@Header("Idempotency-Key") key: String, @Body body: MovementRequest): Response<Envelope<MovementDto>>
    @GET("transactions/{id}") suspend fun movement(@Path("id") id: String): Response<Envelope<MovementDto>>
    @PATCH("transactions/{id}") suspend fun patchMovement(@Path("id") id: String, @Header("X-Expected-Version") version: String, @Body body: MovementPatch): Response<Envelope<MovementDto>>
    @DELETE("transactions/{id}") suspend fun deleteMovement(@Path("id") id: String, @Header("X-Expected-Version") version: String): Response<Envelope<IdResultDto>>
    @GET("summary") suspend fun summary(@Query("from") from: String, @Query("to") to: String, @Query("currency") currency: String? = null, @Tag binding: BoundSession? = null): Response<Envelope<SummaryDto>>
    @GET("budgets") suspend fun budgets(@QueryMap filters: Map<String, String> = emptyMap()): Response<Envelope<List<BudgetDto>>>
    @POST("budgets") suspend fun createBudget(@Body body: BudgetRequest): Response<Envelope<BudgetDto>>
    @GET("budgets/{id}") suspend fun budget(@Path("id") id: String): Response<Envelope<BudgetDto>>
    @PATCH("budgets/{id}") suspend fun patchBudget(@Path("id") id: String, @Header("X-Expected-Version") version: String, @Body body: BudgetPatch): Response<Envelope<BudgetDto>>
    @DELETE("budgets/{id}") suspend fun deleteBudget(@Path("id") id: String, @Header("X-Expected-Version") version: String): Response<Envelope<IdResultDto>>
}
