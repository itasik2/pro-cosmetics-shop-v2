import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeCdek, normalizeYandex, quoteInput } from "../lib/shipping/quotes";
test("СДЭК: нормализация цены и срока; отбрасывание неверной валюты и интервала",()=>{
 const base={tariff_code:136,tariff_name:"Посылка",delivery_sum:1800.2,period_min:2,period_max:4};
 const quotes=normalizeCdek({tariff_codes:[base,{...base,currency:1},{...base,period_min:5},{...base,delivery_sum:-1}]});
 assert.equal(quotes.length,1);assert.equal(quotes[0].priceKzt,1801);assert.equal(quotes[0].estimatedDaysMax,4);
});
test("Яндекс: цена только в тенге, ETA не подменяет срок доставки",()=>{
 const q=normalizeYandex({price:"1234.50",currency_rules:{code:"KZT"},eta:15})[0];
 assert.equal(q.priceKzt,1235);assert.equal(q.estimatedArrivalMinutes,15);assert.equal(q.estimatedDaysMin,undefined);
 assert.throws(()=>normalizeYandex({price:"123",currency_rules:{code:"RUB"}}));
 assert.throws(()=>normalizeYandex({price:"-1",currency_rules:{code:"KZT"}}));
});
test("Проверка веса и размеров; лишние поля запрещены",()=>{
 const base={countryCode:"kz",city:"Павлодар",weightGrams:500,lengthMm:100,widthMm:100,heightMm:100};
 assert.equal(quoteInput.parse(base).countryCode,"KZ");
 assert.equal(quoteInput.safeParse({...base,weightGrams:0}).success,false);
 assert.equal(quoteInput.safeParse({...base,heightMm:0}).success,false);
 assert.equal(quoteInput.safeParse({...base,priceKzt:1}).success,false);
});
