// Trusted arithmetic fixtures only. Generated code stays inside the verifier.
const rules = [
  {
    name: 'Pagination', parameter: 'page size',
    original: (n:number, size:number) => Math.floor(n / size) + 1,
    fixed: (n:number, size:number) => Math.ceil(n / size),
    example: (k:number) => {
      const size = 5 * k;
      return {parameter:size, input:size * k, expected:[k,k,k+1]};
    }
  },
  {
    name: 'Access expiry', parameter: 'expiry second',
    original: (now:number, end:number) => now <= end,
    fixed: (now:number, end:number) => now < end,
    example: (k:number) => ({parameter:k*3600, input:k*3600, expected:[true,false,false]})
  },
  {
    name: 'Half refund', parameter: 'divisor',
    original: (cents:number, divisor:number) => Math.floor(cents / divisor),
    fixed: (cents:number, divisor:number) => Math.round(cents / divisor),
    example: (k:number) => ({parameter:2, input:200*k+1, expected:[100*k,100*k+1,100*k+1]})
  }
];

export const scenarioCount = rules.length * 8;
export const extendedCount = scenarioCount + 8;

export function checkScenario(index:number) {
  if (!Number.isInteger(index) || index < 0 || index >= extendedCount) throw new RangeError('Invalid scenario index');
  const rule = index < scenarioCount ? rules[index % rules.length] : {
    name:'February length', parameter:'month',
    original:(year:number) => year % 4 === 0 ? 29 : 28,
    fixed:(year:number) => new Date(Date.UTC(year,2,0)).getUTCDate(),
    example:() => ({parameter:2,input:[1700,1800,1900,2100,2200,2300,2500,2600][index-scenarioCount],expected:[28,28,28]})
  };
  const {parameter,input,expected} = rule.example(1 + Math.floor(index / rules.length));
  const samples = expected.map((want,i) => {
    const value = input + i - 1;
    return {value, want, before:rule.original(value,parameter), after:rule.fixed(value,parameter)};
  });
  const verified = samples.every(({want,before,after},i) => after === want && (before !== want) === (i === 1));
  return {index, name:rule.name, setting:rule.parameter, parameter, samples, verified};
}
