import { notFound, redirect, type Metadata, type PageProps } from '@reeywhaar/bananacms'
import { away, boom, ping, touch } from '../../../actions.ts'

type Props = PageProps<{ id: string }>

// A form's action returns nothing, as React types it: ping's word is for the tests
// that call it as the page's JavaScript does, and the form is where they find its id.
const pingForm = ping as unknown as () => Promise<void>

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params
  if (id === 'missing') notFound()
  if (id === 'old') redirect('/posts/new')
  return { title: `Post ${id}` }
}

export default async function PostPage({ params }: Props) {
  const { id } = await params
  // after its metadata has resolved
  if (id === 'gone') notFound()
  return (
    <>
      <h1>Post {id}</h1>
      <form action={touch}>
        <button>Touch</button>
      </form>
      <form action={boom}>
        <button>Boom</button>
      </form>
      <form action={pingForm}>
        <button>Ping</button>
      </form>
      <form action={away}>
        <button>Away</button>
      </form>
    </>
  )
}
